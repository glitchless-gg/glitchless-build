#if UNITY_EDITOR
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Invoked only by Build's explicit -executeMethod launch. SessionState survives
// a script reload during import, but never a later opening of this project.
public static class GlitchlessBuildPlay
{
    const string Pending = "GlitchlessBuildPlay.Deadline";

    public static void Start()
    {
        if (Application.isBatchMode || EditorApplication.isPlayingOrWillChangePlaymode) return;
        SessionState.SetFloat(Pending, (float)EditorApplication.timeSinceStartup + 120f);
        Resume();
    }

    [InitializeOnLoadMethod]
    static void Resume()
    {
        if (SessionState.GetFloat(Pending, 0f) == 0f) return;
        EditorApplication.update -= WhenReady;
        EditorApplication.update += WhenReady;
    }

    static void WhenReady()
    {
        bool expired = EditorApplication.timeSinceStartup >= SessionState.GetFloat(Pending, 0f);
        if (!expired && (EditorApplication.isCompiling || EditorApplication.isUpdating)) return;
        EditorApplication.update -= WhenReady;
        SessionState.EraseFloat(Pending);
        if (EditorApplication.isPlayingOrWillChangePlaymode) return;
        if (expired || EditorUtility.scriptCompilationFailed)
        {
            Debug.LogWarning("Build could not start Play mode. Check the Unity Console, then press Play.");
            return;
        }

        // A fresh checkout can open on an empty, untitled scene. Never replace
        // a saved scene, an unsaved edit, a multi-scene setup or an explicit start scene.
        var active = SceneManager.GetActiveScene();
        if (!EditorSceneManager.playModeStartScene && SceneManager.sceneCount == 1 &&
            active.IsValid() && !active.isDirty && string.IsNullOrEmpty(active.path))
        {
            string scene = FirstScene();
            if (!string.IsNullOrEmpty(scene)) EditorSceneManager.OpenScene(scene);
        }
        EditorApplication.EnterPlaymode();
    }

    static string FirstScene()
    {
        foreach (var scene in EditorBuildSettings.scenes)
            if (scene.enabled && AssetDatabase.LoadAssetAtPath<SceneAsset>(scene.path))
                return scene.path;
        var scenes = AssetDatabase.FindAssets("t:Scene", new[] { "Assets" });
        return scenes.Length == 1 ? AssetDatabase.GUIDToAssetPath(scenes[0]) : null;
    }
}
#endif
