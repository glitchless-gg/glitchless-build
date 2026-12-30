"""Offline CPU worker. Estimate a shared neutral head from independent views."""
# ruff: noqa: E402 -- Install the offline guard before loading third-party modules.

import json
from pathlib import Path
import sys


def offline(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise PermissionError("GNM fitting is offline")


sys.addaudithook(offline)
root = Path(sys.argv[1])
sys.path[:0] = [str(root), str(Path(__file__).parent)]

import numpy as np
from gnm.prediction import gnm_loader
from gnm.prediction.fitter import collection, first_order_fitter, forward, parameters
from gnm.prediction.fitter.losses import face_losses
from gnm.prediction.fitter.processors import (
    box,
    gmr as mesh,
    image_io,
    intrinsics,
    landmark_weights,
    landmarks as dense,
    pipeline,
    pnp_initializer,
)
from gnm.prediction.fitter.scenarios import collection_builder, presets, scenario
from gnm.prediction.predictors import gmr, landmarks
from gnm.prediction.predictors.detectors import iterative_detector
from gnm.shape import gnm_jax, gnm_numpy
from transfer import transfer


def estimate(head, detector, regressor, images):
    model = gnm_jax.GNM.from_gnm(head)
    builder = collection_builder.CollectionBuilder.from_scenario(
        scenario.Scenario.SINGLE_PERSON_IMAGES,
        gnm_np=head,
        image_processor=image_io.ImageProcessor.from_images(images),
    )
    processors = pipeline.ProcessorPipeline(
        processors=(
            builder.processors[0],
            box.IndependentImageBoxProcessor(
                detector=iterative_detector.IterativeDetector(model=detector)
            ),
            dense.DenseLandmarksProcessor(model=detector, refinement_steps=0),
            *builder.processors[1:],
            landmark_weights.OutOfFrameWeightsProcessor(),
            intrinsics.IntrinsicsFromImageSizeProcessor(),
            mesh.GMRProcessor(model=regressor, gnm_np=head),
            pnp_initializer.GNMPnPInitializer(gnm_np=head),
        )
    )
    obs, initial = processors.process(
        collection.Collection(), parameters.FittingParameters()
    )
    solver = first_order_fitter.FirstOrderFitter(
        stages=presets.same_person_preset(),
        forward_fn=lambda parameters, collection: forward.landmark_fitting_forward(
            gnm_jnp=model, parameters=parameters, collection=collection
        ),
        losses=face_losses.build_face_loss(gnm_np=head),
        verbose=False,
    )
    _, fitted = solver.process(obs, initial)
    identity = np.asarray(fitted.gnm.identity.value).reshape(-1)
    if identity.shape != (253,) or not np.isfinite(identity).all():
        raise ValueError("Invalid GNM identity. Check front and angled photos.")
    return np.asarray(head(identity=identity)).reshape(-1, 3)


head = gnm_numpy.GNM.from_custom_file(str(root / "gnm_head.npz"))
gnm_loader.register_fitter_vertex_groups(head)
detector = landmarks.LandmarkModel.from_custom_dir(str(root / "glr"))
regressor = gmr.GMRModel.from_custom_dir(
    str(root / "gmr"), signature="inference_with_camera_to_image"
)
if sys.argv[2] == "fit":
    request = json.loads(Path("request.json").read_text())
    images = [
        np.fromfile(f"{i}.rgb", dtype=np.uint8).reshape(768, 768, 3)
        for i in range(request["count"])
    ]
    vertices = estimate(head, detector, regressor, images)
    weights = np.loadtxt(root / "gnm/shape/data/landmarks/head_sparse_68.txt")
    metrics = transfer(vertices, head.triangles, weights, request["eyes"], request.get("jaw"))
    Path("metrics.json").write_text(json.dumps(metrics, allow_nan=False))
