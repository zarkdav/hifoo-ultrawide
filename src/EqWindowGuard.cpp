#include <windows.h>
#include <cwchar>

static HINSTANCE module;
static HHOOK guard, captionGuard;

static bool isEqualizer(const wchar_t* name)
{
    return name && !IS_INTRESOURCE(name) && std::wcscmp(name, L"Equalizer") == 0;
}

static LRESULT CALLBACK guardEqualizer(int code, WPARAM wParam, LPARAM lParam)
{
    HWND window = reinterpret_cast<HWND>(wParam);
    if (code == HCBT_CREATEWND)
    {
        auto* creation = reinterpret_cast<CBT_CREATEWNDW*>(lParam);
        if (!(creation->lpcs->style & WS_CHILD) && isEqualizer(creation->lpcs->lpszName))
        {
            // A layered window has no visible surface until its opacity is initialized.
            creation->lpcs->dwExStyle |= WS_EX_LAYERED;
            creation->lpcs->style &= ~WS_VISIBLE;
        }
    }
    else if (code == HCBT_ACTIVATE)
    {
        wchar_t title[32]{};
        if (GetWindowTextW(window, title, 32) && isEqualizer(title))
        {
            auto style = GetWindowLongPtrW(window, GWL_EXSTYLE);
            SetWindowLongPtrW(window, GWL_EXSTYLE, style | WS_EX_LAYERED);
            SetLayeredWindowAttributes(window, 0, 0, LWA_ALPHA);
            return 1;
        }
    }
    return CallNextHookEx(nullptr, code, wParam, lParam);
}

static LRESULT CALLBACK guardCaption(int code, WPARAM wParam, LPARAM lParam)
{
    if (code >= 0)
    {
        const auto* message = reinterpret_cast<const CWPSTRUCT*>(lParam);
        if (message->message == WM_SETTEXT &&
            !(GetWindowLongPtrW(message->hwnd, GWL_STYLE) & WS_CHILD) &&
            isEqualizer(reinterpret_cast<const wchar_t*>(message->lParam)))
        {
            auto style = GetWindowLongPtrW(message->hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(message->hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED);
            SetLayeredWindowAttributes(message->hwnd, 0, 0, LWA_ALPHA);
        }
    }
    return CallNextHookEx(nullptr, code, wParam, lParam);
}
extern "C" __declspec(dllexport) BOOL __cdecl StartEqualizerGuard(DWORD thread)
{
    guard = SetWindowsHookExW(WH_CBT, guardEqualizer, module, thread);
    captionGuard = SetWindowsHookExW(WH_CALLWNDPROC, guardCaption, module, thread);
    return guard != nullptr || captionGuard != nullptr;
}

extern "C" __declspec(dllexport) void __cdecl StopEqualizerGuard()
{
    if (guard) UnhookWindowsHookEx(guard);
    if (captionGuard) UnhookWindowsHookEx(captionGuard);
    guard = captionGuard = nullptr;
}

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID)
{
    if (reason == DLL_PROCESS_ATTACH) module = instance;
    return TRUE;
}
