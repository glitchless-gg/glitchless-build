#include "GlitchlessPlaytestSubsystem.h"
#include "Misc/CoreMisc.h"
#include "Modules/ModuleManager.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, GlitchlessPlaytest)

#if WITH_EDITOR
#include "Async/Async.h"
#include "Containers/Ticker.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformApplicationMisc.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "InputKeyEventArgs.h"
#include "IPAddress.h"
#include "Misc/Base64.h"
#include "Misc/App.h"
#include "Serialization/JsonWriter.h"
#include "SocketSubsystem.h"
#include "Sockets.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SCompoundWidget.h"
#include "Widgets/SViewport.h"
#include "Widgets/Text/STextBlock.h"
#include "GlitchlessPlaytestImage.inl"

#define LOCTEXT_NAMESPACE "GlitchlessPlaytest"

namespace
{
// One direct local HTTP request. No proxies, DNS, redirects or variable hosts.
// Never send the channel key or the note until this project is identified.
int32 Request(ISocketSubsystem& Sockets, int32 Port, const FString& Channel, const FString* Body,
              bool bSample, double Deadline)
{
    auto Address = Sockets.CreateInternetAddr(FNetworkProtocolTypes::IPv4);
    Address->SetIp(0x7f000001);
    Address->SetPort(Port);
    auto Socket = Sockets.CreateUniqueSocket(NAME_Stream, TEXT("Playtest"), FNetworkProtocolTypes::IPv4);
    if (!Socket || !Socket->SetNonBlocking() || !Socket->Connect(*Address)) return 0;

    const FString Wire = Body
        ? FString::Printf(
            TEXT("POST %s HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n")
            TEXT("Content-Type: application/json\r\nX-Glitchless-Pair: %s\r\nContent-Length: %d\r\n\r\n%s"),
            bSample ? TEXT("/playtest") : TEXT("/feedback/compose"), Port, *Channel.Mid(25), FTCHARToUTF8(**Body).Length(), **Body)
        : FString::Printf(TEXT("GET /ready HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n"), Port);
    const FTCHARToUTF8 Data(*Wire);
    const double Until = FMath::Min(Deadline, FPlatformTime::Seconds() + (Body ? 1.5 : 0.3));
    const auto Ready = [&](ESocketWaitConditions::Type Op)
    {
        const double Left = Until - FPlatformTime::Seconds();
        return Left > 0 && Socket->Wait(Op, FTimespan::FromSeconds(Left));
    };
    for (int32 Sent = 0; Sent < Data.Length(); )
    {
        int32 Count = 0;
        if (!Ready(ESocketWaitConditions::WaitForWrite) ||
            !Socket->Send(reinterpret_cast<const uint8*>(Data.Get()) + Sent, Data.Length() - Sent, Count) || Count <= 0)
            return 0;
        Sent += Count;
    }
    uint8 Reply[2048];
    int32 Got = 0;
    while (Got < 2048)
    {
        if (!Ready(ESocketWaitConditions::WaitForRead)) return 0;
        int32 Count = 0;
        if (!Socket->Recv(Reply + Got, 2048 - Got, Count) || Count <= 0) break;
        Got += Count;
        if (Body && Got >= 13) break;
    }
    if (Got < 13 || Got >= 2048) return 0;
    if (Body && FMemory::Memcmp(Reply, "HTTP/1.1 409 ", 13) == 0) return 409;
    if (FMemory::Memcmp(Reply, "HTTP/1.1 200 ", 13) != 0) return 0;
    if (Body) return 200;
    const FString Identity = TEXT("\r\n\r\nglitchless:") + Channel.Left(24);
    const FTCHARToUTF8 Expected(*Identity);
    if (Got < Expected.Length() || FMemory::Memcmp(Reply + Got - Expected.Length(), Expected.Get(), Expected.Length()) != 0)
        return 0;
    // This must be the full body, not a suffix after an earlier header boundary.
    for (int32 I = 0; I < Got - Expected.Length(); ++I)
        if (FMemory::Memcmp(Reply + I, "\r\n\r\n", 4) == 0) return 0;
    return 200;
}

int32 PostToBuild(ISocketSubsystem& Sockets, const FString& Body, bool bSample = false,
                  double Deadline = MAX_dbl, const std::atomic<bool>* Cancel = nullptr)
{
    const FString Channel = TEXT("GLITCHLESS_PLAYTEST_CHANNEL");
    if (Channel.Len() != 49 || Channel[24] != '-') return 0;
    for (int32 I = 0; I < Channel.Len(); ++I)
        if (I != 24 && !(Channel[I] >= '0' && Channel[I] <= '9') && !(Channel[I] >= 'a' && Channel[I] <= 'f')) return 0;

    for (int32 Port = 5393; Port <= 5399; ++Port)
    {
        if ((Cancel && Cancel->load()) || FPlatformTime::Seconds() >= Deadline) return 0;
        if (Request(Sockets, Port, Channel, nullptr, bSample, Deadline) == 200 && !(Cancel && Cancel->load()))
            return Request(Sockets, Port, Channel, &Body, bSample, Deadline);
    }
    return 0;
}
}

class SGlitchlessPlaytest : public SCompoundWidget
{
    struct FControl
    {
        FString Label;
        float Min;
        float Max;
        float Initial;
        float Value;
        FGlitchlessSliderChange Apply;
        void Change(float Next) { Value = Next; Apply.ExecuteIfBound(Value); }
    };

    TArray<TSharedPtr<FControl>> Controls;
    TWeakObjectPtr<UGameViewportClient> Viewport;
    TWeakObjectPtr<APlayerController> Player;
    TWeakPtr<SWidget> PriorFocus;
    EMouseCaptureMode Capture{};
    EMouseLockMode Lock{};
    bool bHadCursor = false;
    bool bIgnored = false;
    bool bSending = false;
    bool bShowing = false;
    TSharedPtr<SVerticalBox> Rows;
    TSharedPtr<SEditableTextBox> Note;
    FString Screenshot;
    FText Status;

public:
    SLATE_BEGIN_ARGS(SGlitchlessPlaytest) {}
    SLATE_END_ARGS()

    void Construct(const FArguments&, UGameViewportClient* Client)
    {
        Viewport = Client;
        Client->OnInputKey().AddSP(this, &SGlitchlessPlaytest::HandleShortcut);
        const FLinearColor Mint(0.10f, 0.92f, 0.55f);
        ChildSlot.HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(12)
        [
            SNew(SBox).WidthOverride(320)
            [
                SNew(SBorder).Padding(14).BorderImage(FCoreStyle::Get().GetBrush("WhiteBrush"))
                .BorderBackgroundColor(FLinearColor(0.01f, 0.025f, 0.055f, 0.97f))
                [
                    SNew(SScrollBox)
                    + SScrollBox::Slot().Padding(0, 0, 0, 8)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().VAlign(VAlign_Center)
                        [ SNew(STextBlock).ColorAndOpacity(Mint).Text(LOCTEXT("Title", "Feedback  /  Shift + F8")) ]
                        + SHorizontalBox::Slot().AutoWidth()
                        [ SNew(SButton).Text(LOCTEXT("Back", "Back to game")).OnClicked_Lambda([this] { Hide(); return FReply::Handled(); }) ]
                    ]
                    + SScrollBox::Slot()
                    [ SAssignNew(Rows, SVerticalBox) ]
                    + SScrollBox::Slot().Padding(0, 6)
                    [
                        SNew(SButton).Text(LOCTEXT("Reset", "Reset sliders"))
                        .Visibility_Lambda([this] { return Controls.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
                        .OnClicked_Lambda([this]
                        {
                            const auto Snapshot = Controls;
                            for (const auto& Item : Snapshot) Item->Change(Item->Initial);
                            return FReply::Handled();
                        })
                    ]
                    + SScrollBox::Slot().Padding(0, 4)
                    [ SAssignNew(Note, SEditableTextBox).HintText(LOCTEXT("Prompt", "Optional note")) ]
                    + SScrollBox::Slot().Padding(0, 4)
                    [
                        SNew(SButton).HAlign(HAlign_Center).IsEnabled_Lambda([this] { return !bSending; })
                        .Text_Lambda([this] { return Screenshot.IsEmpty() ? LOCTEXT("Attach", "Message with screenshot") : LOCTEXT("Remove", "Remove screenshot"); })
                        .OnClicked(this, &SGlitchlessPlaytest::ToggleScreenshot)
                    ]
                    + SScrollBox::Slot().Padding(0, 4)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().Padding(0, 0, 6, 0)
                        [ SNew(SButton).HAlign(HAlign_Center).Text(LOCTEXT("Send", "Talk or type to Glitchy"))
                          .OnClicked(this, &SGlitchlessPlaytest::Review).IsEnabled_Lambda([this] { return !bSending; }) ]
                        + SHorizontalBox::Slot().AutoWidth()
                        [ SNew(SButton).Text(LOCTEXT("Copy", "Copy note")).OnClicked(this, &SGlitchlessPlaytest::CopyNote) ]
                    ]
                    + SScrollBox::Slot()
                    [ SNew(STextBlock).AutoWrapText(true).Text_Lambda([this] { return Status; }) ]
                ]
            ]
        ];
    }

    bool Add(const FString& Name, float Min, float Max, float Initial, FGlitchlessSliderChange Apply)
    {
        const FString Label = Name.TrimStartAndEnd();
        if (!Apply.IsBound() || Label.IsEmpty() || Label.Len() > 32 ||
            !FMath::IsFinite(Min) || !FMath::IsFinite(Max) || !FMath::IsFinite(Initial) ||
            Min < -1.e6f || Max > 1.e6f || Min >= Max || Initial < Min || Initial > Max) return false;
        for (TCHAR Char : Label) if (Char < 32 || Char == 127) return false;
        Controls.RemoveAll([&](const auto& Item) { return Item->Label == Label || !Item->Apply.IsBound(); });
        if (Controls.Num() >= 3) return false;
        auto Item = MakeShared<FControl>(FControl{ Label, Min, Max, Initial, Initial, Apply });
        Controls.Add(Item);
        Rows->ClearChildren();
        for (const auto& Setting : Controls)
        {
            Rows->AddSlot().AutoHeight().Padding(0, 4)
            [
                SNew(STextBlock).AutoWrapText(true).Text_Lambda([Setting]
                {
                    return FText::Format(LOCTEXT("Value", "{0}   {1}"), FText::FromString(Setting->Label), FText::AsNumber(Setting->Value));
                })
            ];
            Rows->AddSlot().AutoHeight()
            [
                SNew(SSlider).MinValue(Setting->Min).MaxValue(Setting->Max)
                .StepSize((Setting->Max - Setting->Min) / 100.f)
                .SliderHandleColor(FLinearColor(0.10f, 0.92f, 0.55f))
                .Value_Lambda([Setting] { return Setting->Value; })
                .OnValueChanged_Lambda([Setting](float Value) { Setting->Change(Value); })
            ];
        }
        return true;
    }

    void Show()
    {
        auto* Client = Viewport.Get();
        auto* PC = Client && Client->GetWorld() ? Client->GetWorld()->GetFirstPlayerController() : nullptr;
        if (bShowing || !PC || !PC->IsLocalController()) return;
        bShowing = true;
        Player = PC;
        PriorFocus = FSlateApplication::Get().GetKeyboardFocusedWidget();
        Capture = Client->GetMouseCaptureMode();
        Lock = Client->GetMouseLockMode();
        bIgnored = Client->IgnoreInput();
        bHadCursor = PC->ShouldShowMouseCursor();
        Client->AddViewportWidgetContent(AsShared(), 10000);
        PC->FlushPressedKeys();
        PC->SetShowMouseCursor(true);
        PC->SetInputMode(FInputModeUIOnly().SetWidgetToFocus(AsShared()).SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock));
    }

    void Hide()
    {
        auto* Client = Viewport.Get();
        if (!bShowing || !Client) return;
        bShowing = false;
        SetVisibility(EVisibility::Visible);
        Client->RemoveViewportWidgetContent(AsShared());
        if (auto* PC = Player.Get())
        {
            PC->SetShowMouseCursor(bHadCursor);
            if (bIgnored)
                PC->SetInputMode(FInputModeUIOnly().SetWidgetToFocus(PriorFocus.Pin()));
            else if (bHadCursor)
                PC->SetInputMode(FInputModeGameAndUI().SetWidgetToFocus(PriorFocus.Pin()).SetHideCursorDuringCapture(Client->HideCursorDuringCapture()));
            else
                PC->SetInputMode(FInputModeGameOnly());
            Client->SetMouseCaptureMode(Capture);
            Client->SetMouseLockMode(Lock);
            Client->SetIgnoreInput(bIgnored);
        }
        Player.Reset();
    }

    virtual bool SupportsKeyboardFocus() const override { return true; }

    virtual FReply OnPreviewKeyDown(const FGeometry&, const FKeyEvent& Event) override
    {
        if (Event.GetKey() == EKeys::F8 && Event.IsShiftDown())
        {
            Hide();
            return FReply::Handled();
        }
        return FReply::Unhandled();
    }

private:
    void HandleShortcut(const FInputKeyEventArgs& Args)
    {
        if (Args.Key == EKeys::F8 && Args.Event == IE_Pressed && FSlateApplication::Get().GetModifierKeys().IsShiftDown())
            Show();
    }

    FReply ToggleScreenshot()
    {
        if (!Screenshot.IsEmpty())
        {
            Screenshot.Reset();
            Status = FText::GetEmpty();
            return FReply::Handled();
        }
        Status = LOCTEXT("NoFrame", "Couldn't capture the game. You can still send a note.");
        if (!FApp::CanEverRender() || !bShowing || bSending || !GetVisibility().IsVisible())
            return FReply::Handled();
        // Slate can still return the previous backbuffer on the click frame.
        // Let one full frame render without the draft over the game.
        SetVisibility(EVisibility::Hidden);
        FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateSP(
            this, &SGlitchlessPlaytest::CaptureFrame, GFrameCounter + 2));
        return FReply::Handled();
    }

    bool CaptureFrame(float, uint64 ReadyFrame)
    {
        if (!bShowing || GetVisibility() != EVisibility::Hidden) return false;
        if (GFrameCounter < ReadyFrame) return true;
        auto* Client = Viewport.Get();
        const auto Game = Client ? Client->GetGameViewportWidget() : nullptr;
        // Restrict capture to this viewport, even when PIE shares an editor window.
        TArray<FColor> Pixels;
        FIntVector Size(0, 0, 0);
        const bool bCaptured = Game && FSlateApplication::Get().TakeScreenshot(Game.ToSharedRef(), Pixels, Size);
        SetVisibility(EVisibility::Visible);
        if (bShowing && bCaptured && Size.X > 0 && Size.Y > 0 && int64(Size.X) * Size.Y == Pixels.Num())
        {
            int32 Width = 0, Height = 0;
            Screenshot = GlitchlessPlaytestImage::EncodeJpegDataUrl(Pixels, Size.X, Size.Y, 200000, Width, Height);
            if (!Screenshot.IsEmpty()) Review();
        }
        return false;
    }

    FReply CopyNote()
    {
        FString Text = Note->GetText().ToString();
        for (const auto& Item : Controls)
            Text += TEXT("\n") + Item->Label + TEXT(" = ") + FString::SanitizeFloat(Item->Value);
        FPlatformApplicationMisc::ClipboardCopy(*Text);
        Status = LOCTEXT("Copied", "Note and values copied.");
        return FReply::Handled();
    }

    FReply Review()
    {
        const FString Text = Note->GetText().ToString().TrimStartAndEnd();
        if (bSending) return FReply::Handled();
        if (Text.Len() > 16000)
        {
            Status = LOCTEXT("Length", "Use up to 16,000 characters. Shorten or split your note.");
            return FReply::Handled();
        }
        FString Body;
        auto Json = TJsonWriterFactory<>::Create(&Body);
        Json->WriteObjectStart();
        Json->WriteValue(TEXT("note"), Text);
        if (!Screenshot.IsEmpty()) Json->WriteValue(TEXT("screenshot"), Screenshot);
        Json->WriteArrayStart(TEXT("controls"));
        const bool bIncludeValues = !Text.IsEmpty() || !Screenshot.IsEmpty() ||
            Controls.ContainsByPredicate([](const auto& Item) { return Item->Value != Item->Initial; });
        for (const auto& Item : Controls)
        {
            if (!bIncludeValues) break;
            Json->WriteObjectStart();
            Json->WriteValue(TEXT("label"), Item->Label);
            Json->WriteValue(TEXT("value"), Item->Value);
            Json->WriteObjectEnd();
        }
        Json->WriteArrayEnd();
        Json->WriteObjectEnd();
        Json->Close();
        bSending = true;
        Status = LOCTEXT("Sending", "Opening message...");
        TWeakPtr<SGlitchlessPlaytest> Weak = SharedThis(this);
        // Loading the platform socket module for the first time needs the game thread.
        auto* Sockets = ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM);
        Async(EAsyncExecution::ThreadPool, [Body, Text, Weak, Sockets]
        {
            const int32 Result = Sockets ? PostToBuild(*Sockets, Body) : 0;
            AsyncTask(ENamedThreads::GameThread, [Weak, Text, Result]
            {
                if (auto Panel = Weak.Pin())
                {
                    Panel->bSending = false;
                    if (Result == 200)
                    {
                        Panel->Screenshot.Reset();
                        Panel->Status = FText::GetEmpty();
                        if (Panel->Note->GetText().ToString().TrimStartAndEnd() == Text)
                        {
                            Panel->Note->SetText(FText::GetEmpty());
                            Panel->Hide();
                        }
                    }
                    else
                    {
                        Panel->Status = Result == 409 ? LOCTEXT("Busy", "Send or dismiss your open message first. You can reopen it above chat in Build.")
                            : LOCTEXT("Failed", "Open this game in the latest Build or copy your note.");
                    }
                }
            });
        });
        return FReply::Handled();
    }
};

#undef LOCTEXT_NAMESPACE
#endif

void UGlitchlessPlaytestSubsystem::OpenFeedback(const UObject* WorldContextObject)
{
#if WITH_EDITOR
    UWorld* World = WorldContextObject ? WorldContextObject->GetWorld() : nullptr;
    if (auto* Menu = World ? World->GetSubsystem<UGlitchlessPlaytestSubsystem>() : nullptr)
        Menu->ShowPlaytest();
#else
    // The playtest kit also installs standalone. Only call the already-loaded SDK.
    if (UClass* Api = FindObject<UClass>(nullptr, TEXT("/Script/Glitchless.GlitchlessBlueprintLibrary")))
    {
        if (UFunction* Show = Api->FindFunctionByName(TEXT("ShowBugReportDialog")))
            if (Show->HasAllFunctionFlags(FUNC_Static) && Show->ParmsSize == 0)
                Api->GetDefaultObject()->ProcessEvent(Show, nullptr);
    }
#endif
}

bool UGlitchlessPlaytestSubsystem::DoesSupportWorldType(EWorldType::Type Type) const
{
    return WITH_EDITOR && (Type == EWorldType::PIE || (Type == EWorldType::Game && IsRunningGame()));
}

void UGlitchlessPlaytestSubsystem::Track(const FString& EventName)
{
#if WITH_EDITOR
    if (!Started || EventName.IsEmpty() || EventName.Len() > 40 || !FChar::IsAlpha(EventName[0])) return;
    for (const TCHAR C : EventName)
        if (C > 127 || (!FChar::IsAlnum(C) && C != '_')) return;
    if (Milestones.Num() == 96)
    {
        Milestones.RemoveAt(0, 1, EAllowShrinking::No);
        bPartial = true;
    }
    Milestones.Emplace(EventName, FMath::RoundToInt32((FPlatformTime::Seconds() - Started) * 1000));
    bDirty = true;
#endif
}

void UGlitchlessPlaytestSubsystem::Tick(float DeltaTime)
{
    Super::Tick(DeltaTime);
#if WITH_EDITOR
    if (!Started) return;
    const double Now = FPlatformTime::Seconds();
    const int32 Ms = FMath::Clamp(FMath::RoundToInt32((Now - PreviousFrame) * 1000), 1, 60000);
    PreviousFrame = Now;
    if (FrameTimes.Num() < 120) FrameTimes.Add(Ms);
    else FrameTimes[FrameIndex++ % 120] = Ms;
    if (CancelSample || Now < NextSample) return;
    bDirty = false;
    CancelSample = MakeShared<std::atomic<bool>>(false);
    auto* Sockets = ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM);
    TWeakObjectPtr<UGlitchlessPlaytestSubsystem> Weak(this);
    Async(EAsyncExecution::ThreadPool, [Body = SampleBody(Now), Sockets, Weak, Cancel = CancelSample]
    {
        const bool bOnline = Sockets && PostToBuild(*Sockets, Body, true, MAX_dbl, Cancel.Get()) == 200;
        AsyncTask(ENamedThreads::GameThread, [Weak, bOnline]
        {
            if (auto* Kit = Weak.Get())
            {
                Kit->CancelSample.Reset();
                Kit->bDirty |= !bOnline;
                Kit->NextSample = FPlatformTime::Seconds() + (bOnline ? 2 : 10);
            }
        });
    });
#endif
}

#if WITH_EDITOR
FString UGlitchlessPlaytestSubsystem::SampleBody(double Now) const
{
    FString Body;
    auto Json = TJsonWriterFactory<>::Create(&Body);
    Json->WriteObjectStart();
    Json->WriteValue(TEXT("elapsedMs"), FMath::RoundToInt32((Now - Started) * 1000));
    Json->WriteValue(TEXT("partial"), bPartial);
    Json->WriteValue(TEXT("automated"), FApp::IsUnattended() || !FApp::CanEverRender());
    Json->WriteArrayStart(TEXT("frames"));
    for (int32 Frame : FrameTimes) Json->WriteValue(Frame);
    Json->WriteArrayEnd();
    Json->WriteArrayStart(TEXT("events"));
    for (const auto& Event : Milestones)
    {
        Json->WriteObjectStart();
        Json->WriteValue(TEXT("name"), Event.Key);
        Json->WriteValue(TEXT("atMs"), Event.Value);
        Json->WriteObjectEnd();
    }
    Json->WriteArrayEnd();
    Json->WriteObjectEnd();
    Json->Close();
    return Body;
}
#endif

void UGlitchlessPlaytestSubsystem::OnWorldBeginPlay(UWorld& World)
{
    Super::OnWorldBeginPlay(World);
#if WITH_EDITOR
    if (auto* Client = World.GetGameViewport())
    {
        Started = PreviousFrame = FPlatformTime::Seconds();
        NextSample = Started + 1;
        Track(TEXT("play_started"));
        Panel = SNew(SGlitchlessPlaytest, Client);
    }
#endif
}

void UGlitchlessPlaytestSubsystem::OnWorldEndPlay(UWorld& World)
{
#if WITH_EDITOR
    // A level change or exit can interrupt the normal two-second sample.
    // Never wait beyond a short, shared loopback deadline during teardown.
    if (CancelSample) CancelSample->store(true);
    if (Started && (bDirty || CancelSample) && !FrameTimes.IsEmpty())
    {
        const double Now = FPlatformTime::Seconds();
        if (auto* Sockets = ISocketSubsystem::Get(PLATFORM_SOCKETSUBSYSTEM))
            PostToBuild(*Sockets, SampleBody(Now), true, Now + 0.12);
    }
    Started = 0;
    if (Panel) Panel->Hide();
    Panel.Reset();
#endif
    Super::OnWorldEndPlay(World);
}

bool UGlitchlessPlaytestSubsystem::AddSlider(const FString& Label, float Minimum, float Maximum,
                                             float DefaultValue, FGlitchlessSliderChange Apply)
{
#if WITH_EDITOR
    return Panel && Panel->Add(Label, Minimum, Maximum, DefaultValue, Apply);
#else
    return false;
#endif
}

void UGlitchlessPlaytestSubsystem::ShowPlaytest()
{
#if WITH_EDITOR
    if (Panel) Panel->Show();
#endif
}
