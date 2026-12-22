#if UNITY_EDITOR || (DEVELOPMENT_BUILD && UNITY_STANDALONE)
using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

// Editor Play mode and desktop development players only. Values live for this run.
public sealed class GlitchlessPlaytest : MonoBehaviour
{
    sealed class Knob
    {
        public MonoBehaviour owner;
        public string label;
        public float min, max, initial, value;
        public Action<float> apply;
        public void Set(float next)
        {
            if (next == value || !owner || !owner.isActiveAndEnabled) return;
            value = next;
            apply(next);
        }
    }

    [Serializable] sealed class Reading { public string label; public float value; }
    [Serializable] class Feedback { public string note; public Reading[] controls; }
    [Serializable] sealed class FrameFeedback : Feedback { public string screenshot; }

    [Serializable] sealed class Milestone { public string name; public int atMs; }
    [Serializable] sealed class Sample
    {
        public int elapsedMs, errors;
        public bool partial, automated;
        public List<int> frames = new List<int>(120);
        public List<Milestone> events = new List<Milestone>(96);
    }
    readonly Sample sample = new Sample();
    double started, nextSample;
    int frameIndex;
    bool sampling, dirty;
    readonly CancellationTokenSource live = new CancellationTokenSource();

    static GlitchlessPlaytest menu;
    public static bool IsOpen => menu && menu.open;

    readonly List<Knob> knobs = new List<Knob>(3);
    const string Channel = "GLITCHLESS_PLAYTEST_CHANNEL";
    const string Offline = "Open this game in Build or copy your feedback.";
    string note = "", status = "", screenshot = "";
    bool open, visible, f8Held, sending, closeAfterHandoff;
    CursorLockMode cursorLock;
    int priorFocus;
    Vector2 scroll;

    public static void OpenFeedback()
    {
        StartMenu();
        if (!menu.open) menu.Toggle();
    }

#if GLITCHLESS_GAME_SDK
    int captureFrame = -1;
    System.Collections.IEnumerator Capture()
    {
        captureFrame = Time.frameCount;
        // Give the menu a full repaint while hidden before sampling the game.
        yield return null;
        yield return new WaitForEndOfFrame();
        if (captureFrame < 0) yield break;
        captureFrame = -1;
        var texture = GlitchlessSdk.BugScreenshot.Capture();
        try
        {
            screenshot = GlitchlessSdk.BugScreenshot.Fit(texture) ?? "";
            status = screenshot.Length > 0 ? "Choose Message Glitchy to check the picture." : "Screenshot unavailable.";
        }
        finally { if (texture) Destroy(texture); }
    }
#endif

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
    static void StartMenu()
    {
        if (menu) return;
        var host = new GameObject("Glitchless Playtest");
        DontDestroyOnLoad(host);
        menu = host.AddComponent<GlitchlessPlaytest>();
        menu.started = Time.realtimeSinceStartupAsDouble;
        menu.nextSample = menu.started + 1;
        menu.sample.automated = Application.isBatchMode;
        Track("play_started");
    }

    public static void Track(string eventName)
    {
        if (!menu || string.IsNullOrEmpty(eventName) || eventName.Length > 40 ||
            !Regex.IsMatch(eventName, @"\A[a-zA-Z][a-zA-Z0-9_]*\z")) return;
        var data = menu.sample;
        if (data.events.Count == 96) { data.events.RemoveAt(0); data.partial = true; }
        data.events.Add(new Milestone {
            name = eventName, atMs = (int)((Time.realtimeSinceStartupAsDouble - menu.started) * 1000)
        });
        menu.dirty = true;
    }

    void OnEnable() { Application.logMessageReceived += CountError; }
    void CountError(string message, string stack, LogType type)
    {
        if (type == LogType.Exception || type == LogType.Error || type == LogType.Assert)
            sample.errors = Math.Min(999999, sample.errors + 1);
    }

    void Update()
    {
        int ms = Mathf.Clamp(Mathf.RoundToInt(Time.unscaledDeltaTime * 1000), 1, 60000);
        if (sample.frames.Count < 120) sample.frames.Add(ms);
        else sample.frames[frameIndex++ % 120] = ms;
        double now = Time.realtimeSinceStartupAsDouble;
        if (sampling || now < nextSample) return;
        sample.elapsedMs = (int)((now - started) * 1000);
        SendSample(JsonUtility.ToJson(sample));
    }

    static HttpClient LocalClient() => new HttpClient(new HttpClientHandler {
        AllowAutoRedirect = false, UseCookies = false, UseProxy = false
    }) { Timeout = TimeSpan.FromSeconds(4), MaxResponseContentBufferSize = 4096 };

    async void SendSample(string json)
    {
        sampling = true;
        dirty = false;
        bool online = await PostSample(json, live.Token);
        if (this) nextSample = Time.realtimeSinceStartupAsDouble + (online ? 2 : 10);
        dirty |= !online;
        sampling = false;
    }

    static async Task<bool> PostSample(string json, CancellationToken cancel)
    {
        try
        {
            using var client = LocalClient();
            var address = await FindBuild(client, Channel.Substring(0, 24), cancel);
            if (address == null || cancel.IsCancellationRequested) return false;
            client.DefaultRequestHeaders.Add("X-Glitchless-Pair", Channel.Substring(25));
            using var body = new StringContent(json, Encoding.UTF8, "application/json");
            using var reply = await client.PostAsync(address + "/playtest", body, cancel);
            return (int)reply.StatusCode == 200;
        }
        catch (Exception) { return false; }
    }

    void OnApplicationQuit()
    {
        live.Cancel();
        if ((!dirty && !sampling) || sample.frames.Count == 0) return;
        sample.elapsedMs = (int)((Time.realtimeSinceStartupAsDouble - started) * 1000);
        string json = JsonUtility.ToJson(sample);
        // The Unity synchronization context stops pumping when Play mode ends.
        // Only wait briefly for the final loopback transfer, off that context.
        using var deadline = new CancellationTokenSource(120);
        var cancel = deadline.Token;
        if (!Task.Run(() => PostSample(json, cancel)).Wait(120)) deadline.Cancel();
    }

    public static void Slider(MonoBehaviour owner, string label, float min, float max,
                              float value, Action<float> apply)
    {
        if (!owner || apply == null || string.IsNullOrWhiteSpace(label) || label.Length > 32
            || !(min >= -1e6f && min < max && max <= 1e6f && value >= min && value <= max))
            throw new ArgumentException("Check the slider owner, label, range and starting value.");
        StartMenu();
        var controls = menu.knobs;
        controls.RemoveAll(k => !k.owner || !k.owner.isActiveAndEnabled || k.label == label);
        if (controls.Count >= 3)
            throw new InvalidOperationException("Choose up to three playtest controls.");
        controls.Add(new Knob { owner = owner, label = label, min = min, max = max,
                                initial = value, value = value, apply = apply });
    }

    void Toggle()
    {
        if (!open)
        {
            priorFocus = GUIUtility.keyboardControl;
            cursorLock = Cursor.lockState;
            visible = Cursor.visible;
        }
        open = !open;
        Cursor.lockState = open ? CursorLockMode.None : cursorLock;
        Cursor.visible = open || visible;
        GUIUtility.keyboardControl = open ? 0 : priorFocus;
    }

    void OnDisable()
    {
        Application.logMessageReceived -= CountError;
        if (open)
        {
            Cursor.lockState = cursorLock;
            Cursor.visible = visible;
            open = false;
        }
    }

    void OnApplicationFocus(bool focused) { if (!focused) f8Held = false; }

    void OnGUI()
    {
#if GLITCHLESS_GAME_SDK
        if (captureFrame >= 0)
        {
            if (Time.frameCount - captureFrame < 5) return;
            StopAllCoroutines();
            captureFrame = -1;
            status = "Screenshot unavailable.";
        }
#endif
        if (closeAfterHandoff)
        {
            closeAfterHandoff = false;
            if (open) Toggle();
        }
        var e = Event.current;
        if (e.keyCode == KeyCode.F8)
        {
            if (e.type == EventType.KeyUp) f8Held = false;
            if (e.type == EventType.KeyDown && !f8Held)
            {
                f8Held = true;
                Toggle();
                e.Use();
            }
        }
        GUI.depth = -100;
        float scale = Mathf.Clamp(Screen.height / 900f, 1f, 2f);
        GUI.matrix = Matrix4x4.Scale(new Vector3(scale, scale, 1));
        float right = Screen.width / scale - 12;
        if (GUI.Button(new Rect(right - 130, 12, 130, 34), open ? "F8   Close" : "F8   Feedback"))
            Toggle();
        if (!open) return;

        knobs.RemoveAll(k => !k.owner || !k.owner.isActiveAndEnabled);
        float width = Mathf.Clamp(right - 12, 1, 380);
        float height = Mathf.Clamp(Screen.height / scale - 66, 1, 396);
        GUILayout.BeginArea(new Rect(right - width, 54, width, height), GUI.skin.window);
        scroll = GUILayout.BeginScrollView(scroll);
        GUILayout.BeginHorizontal();
        GUILayout.Label("LIVE TUNING");
        if (knobs.Count > 0 && GUILayout.Button("Reset", GUILayout.Width(80)))
            foreach (var knob in knobs) knob.Set(knob.initial);
        GUILayout.EndHorizontal();
        if (knobs.Count == 0) GUILayout.Label("No live controls in this scene yet.");
        foreach (var knob in knobs)
        {
            GUILayout.Label($"{knob.label}    {knob.value:G4}");
            knob.Set(GUILayout.HorizontalSlider(knob.value, knob.min, knob.max));
        }
        GUILayout.Space(10);
        GUILayout.Label("What would you change?");
        GUI.enabled = !sending;
        note = GUILayout.TextArea(note, GUILayout.Height(68));
#if GLITCHLESS_GAME_SDK
        if (GUILayout.Button(screenshot.Length > 0 ? "Remove screenshot" : "Attach screenshot", GUILayout.Height(30)))
        {
            if (screenshot.Length > 0) { screenshot = ""; status = ""; }
            else StartCoroutine(Capture());
        }
#endif
        GUILayout.Space(8);
        GUILayout.BeginHorizontal();
        if (GUILayout.Button(sending ? "Opening..." : "Message Glitchy", GUILayout.Height(34))) Review();
        GUI.enabled = knobs.Count > 0 || !string.IsNullOrWhiteSpace(note);
        if (GUILayout.Button("Copy feedback", GUILayout.Height(34)))
        {
            var copy = new StringBuilder(note.Trim());
            foreach (var knob in knobs) copy.Append($"\n{knob.label} = {knob.value:G4}");
            GUIUtility.systemCopyBuffer = copy.ToString().Trim();
            status = "Copied. Paste in Build.";
        }
        GUI.enabled = true;
        GUILayout.EndHorizontal();
        GUILayout.Label(status);
        GUILayout.EndScrollView();
        GUILayout.EndArea();
    }

    static async Task<string> FindBuild(HttpClient client, string project, CancellationToken cancel = default)
    {
        for (int port = 5393; port <= 5399 && !cancel.IsCancellationRequested; ++port)
        {
            string address = "http://127.0.0.1:" + port;
            try
            {
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancel);
                deadline.CancelAfter(400);
                using var reply = await client.GetAsync(address + "/ready", deadline.Token);
                if ((int)reply.StatusCode == 200 &&
                    Encoding.UTF8.GetString(await reply.Content.ReadAsByteArrayAsync()) == "glitchless:" + project)
                    return address;
            }
            catch (HttpRequestException) { }
            catch (OperationCanceledException) { }
        }
        return null;
    }

    async void Review()
    {
        if (sending) return;
        if (note.Trim().Length > 16000)
        {
            status = "Use up to 16,000 characters. Shorten or split your note.";
            return;
        }
        if (!Regex.IsMatch(Channel, @"\A[0-9a-f]{24}-[0-9a-f]{24}\z"))
        {
            status = Offline;
            return;
        }
        sending = true;
        status = "";
        try
        {
            Feedback data = screenshot.Length > 0 ? new FrameFeedback { screenshot = screenshot } : new Feedback();
            data.note = note.Trim();
            data.controls = data.note.Length > 0 || screenshot.Length > 0 || knobs.Exists(k => k.value != k.initial)
                ? knobs.ConvertAll(k => new Reading { label = k.label, value = k.value }).ToArray()
                : Array.Empty<Reading>();
            using var client = LocalClient();
            var address = await FindBuild(client, Channel.Substring(0, 24));
            if (address == null)
            {
                status = Offline;
                return;
            }
            client.DefaultRequestHeaders.Add("X-Glitchless-Pair", Channel.Substring(25));
            using var body = new StringContent(JsonUtility.ToJson(data), Encoding.UTF8, "application/json");
            using var reply = await client.PostAsync(address + "/feedback/compose", body);
            if ((int)reply.StatusCode == 200)
            {
                status = "";
                screenshot = "";
                note = "";
                closeAfterHandoff = open;
            }
            else status = (int)reply.StatusCode == 409
                ? "Send or dismiss your open message first. You can reopen it above chat in Build."
                : Offline;
        }
        catch (Exception)
        {
            status = "Can't reach Build. Copy feedback or try again.";
        }
        finally { sending = false; }
    }
}
#else
// Ordinary builds keep gameplay call sites valid and compile out slider calls.
public static class GlitchlessPlaytest
{
    public static void OpenFeedback()
    {
#if GLITCHLESS_GAME_SDK
        GlitchlessSdk.Glitchless.OpenBugReport();
#endif
    }

    public static bool IsOpen => false;
    [System.Diagnostics.Conditional("UNITY_EDITOR")]
    public static void Track(string eventName) { }
    [System.Diagnostics.Conditional("UNITY_EDITOR")]
    public static void Slider(UnityEngine.MonoBehaviour owner, string label, float min, float max,
                              float value, System.Action<float> apply) { }
}
#endif
