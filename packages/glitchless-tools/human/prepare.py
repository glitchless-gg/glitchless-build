"""Build a portable, offline runtime from pinned upstream files. Requires NumPy."""

import argparse
from prepare_photo import build_photo
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

from prepare_voice import build_voice

BASE = Path(__file__).resolve().parent
HUMANOIT = json.loads((BASE / 'src/humanoit.json').read_text(encoding='utf-8'))
COMMIT = HUMANOIT['runtime']
MHR = 'https://github.com/facebookresearch/MHR/releases/download/v1.2.2/mhr-assets-v1-'
SOURCES = {
    'source.tar.gz': (
        f'https://codeload.github.com/azakhary/humanoit/tar.gz/{COMMIT}',
        HUMANOIT['archiveSha256']),
    'three.tgz': (
        'https://registry.npmjs.org/three/-/three-0.181.2.tgz',
        '492c32ad1815b8ff261d398e0641e97df1f85fbc78cbc0a2d77bcf45de6e5cb0'),
    'common.zip': (MHR + 'common.zip',
                   'e8fa874ccdaa12a87ee830d5aac84581c68bde6dceb919836d75c39671c05724'),
    'lod0.zip': (MHR + 'lod0.zip',
                 '9fb40c41bb2a629c670c2133bde36341546ee37a08ed0128ea2cbe3eb8fb9183'),
    'pngjs.tgz': ('https://registry.npmjs.org/pngjs/-/pngjs-7.0.0.tgz',
                  'c4b71873d48a692dd5eeb1dcb62185c7aafe40f2180c7cc7f30ec71e89a080be'),
}


def archives(tmp, local):
    for name, (url, expected) in SOURCES.items():
        path = (local or tmp) / name
        if not local:
            print(f'Downloading {name}', file=sys.stderr)
            with urllib.request.urlopen(url, timeout=120) as src, path.open('xb') as dest:
                shutil.copyfileobj(src, dest)
        with path.open('rb') as src:
            if hashlib.file_digest(src, 'sha256').hexdigest() != expected:
                raise ValueError(f'{name} does not match the pinned release')
        yield path


def build(tmp, local):
    source, three, common, lod, pngjs = archives(tmp, local)
    result = tmp / 'runtime'
    notices = result / 'notices'
    notices.mkdir(parents=True)
    # Fixed members only. Never extract a repository or run dependency install scripts.
    with tarfile.open(source) as tar:
        def get(name):
            return tar.extractfile(f'humanoit-{COMMIT}/{name}').read()

        (tmp / 'pack.py').write_bytes(get('scripts/body/pack.py'))
        (notices / 'Humanoit-MIT.txt').write_bytes(get('LICENSE'))
        (notices / 'NOTICE.txt').write_bytes(get('public/body/NOTICE.txt'))
        body = result / 'body'
        body.mkdir()
        for name in ('archive', 'creases', 'forefoot', 'index', 'parameters', 'pose-data',
                     'regions', 'rig-controls', 'rig', 'shape'):
            (body / f'{name}.js').write_bytes(get(f'src/body/{name}.js'))
        # Strip the browser-only library loader. The offline CLI supplies verified bytes.
        entry = body / 'archive.js'
        hook = b"import {packFetch} from '../platform/pack-reader.js'"
        if entry.read_bytes().count(hook) != 1:
            raise ValueError('Review the Humanoit body reader')
        entry.write_bytes(entry.read_bytes().replace(hook, b"function packFetch(){throw Error('Local model required')}"))
        (result / 'character').mkdir()
        for name in ('body-tree','age'):
            (result / 'character' / f'{name}.js').write_bytes(get(f'src/character/{name}.js'))
        (result / 'sparse.js').write_bytes(get('src/rig/sparse.js'))
        (result / 'posing').mkdir()
        translate = get('src/posing/translate.js').replace(b"from 'three'", b"from '../three.js'")
        (result / 'posing/translate.js').write_bytes(translate)
    with tarfile.open(three) as tar:
        (result / 'three.js').write_bytes(tar.extractfile('package/build/three.core.min.js').read())
        web = result / 'web'
        web.mkdir()
        for file, source in {
            'three': 'build/three.module.min.js',
            'controls': 'examples/jsm/controls/OrbitControls.js',
            'gltf': 'examples/jsm/loaders/GLTFLoader.js',
            'utils': 'examples/jsm/utils/BufferGeometryUtils.js',
        }.items():
            code = tar.extractfile('package/' + source).read()
            code = code.replace(b'./three.core.min.js', b'three-core')
            code = code.replace(b'../utils/BufferGeometryUtils.js', b'three-utils')
            (web / (file + '.js')).write_bytes(code)
        (notices / 'Three-MIT.txt').write_bytes(tar.extractfile('package/LICENSE').read())
    (result / 'package.json').write_text(json.dumps({'type': 'module', 'humanoit': COMMIT}))
    with tarfile.open(pngjs) as tar:
        images = result / 'pngjs'
        images.mkdir()
        (images / 'package.json').write_text('{"type":"commonjs"}')
        for member in tar:
            if member.isfile() and Path(member.name).parent == Path('package/lib'):
                (images / Path(member.name).name).write_bytes(tar.extractfile(member).read())
        (notices / 'PNGjs-MIT.txt').write_bytes(tar.extractfile('package/LICENSE').read())

    assets = tmp / 'assets'
    assets.mkdir()
    for path, names in [(common, ['rig.npz', 'LICENSE.txt']), (lod, ['lod0.npz'])]:
        with zipfile.ZipFile(path) as archive:
            for name in names:
                with archive.open(name) as src, (assets / name).open('xb') as dest:
                    shutil.copyfileobj(src, dest)
    subprocess.run([sys.executable, str(tmp / 'pack.py')], check=True, cwd=tmp,
                   env={**os.environ, 'HUMANOIT_HOME': str(tmp), 'MHR_ASSETS_DEST': str(tmp),
                        'HUMANOIT_EPIC_ROOT': str(tmp)},
                   stdout=sys.stderr)
    pack = tmp / 'Addons/body'
    (pack / 'LICENSE.txt').rename(notices / 'LICENSE.txt')
    (pack / 'momentum.fmr').rename(result / 'momentum.fmr')
    (result / 'notices' / 'CHANGES.txt').write_text(
        f'Glitchless Human uses Humanoit {COMMIT} (MIT).\n'
        'The body reader omits the browser package loader. The local posing module imports a portable Three.js 0.181.2 build (MIT).\n'
        'The offline portrait fitter adapts Humanoit auto-align, brow tracing and hair envelope fitting.\n'
        'Optional fitted clothing uses Humanoit clothing modules with local Three.js imports.\n'
        'Meta Momentum Human Rig v1.2.2 was repacked by Humanoit. Exported models adapt\n'
        'the body proportions, geometry, weights and pose, adding materials, eyes and motion.\n'
        'See NOTICE.txt and LICENSE.txt for attribution and the Apache 2.0 license.\n')
    build_voice(result, local)
    build_photo(result, local)
    result.rename(BASE / 'runtime')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', type=Path, help='Read all verified inputs locally')
    args = parser.parse_args()
    if os.path.lexists(BASE / 'runtime'):
        sys.exit('The runtime already exists. Use a fresh directory to prepare a new copy.')
    if sys.version_info < (3, 11):
        sys.exit('Use Python 3.11 or newer with NumPy installed.')
    import numpy  # Check before downloading the large inputs.
    with tempfile.TemporaryDirectory(dir=BASE, prefix='.preparing-') as work:
        build(Path(work), args.archives)
    print(json.dumps({'ready': True, 'humanoit': COMMIT, 'mhr': '1.2.2'}))
