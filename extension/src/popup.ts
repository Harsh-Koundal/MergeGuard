import type { ExtensionResponse, ExtensionUser } from "./protocol.js";

const status = document.getElementById("status")!;
const form = document.getElementById("connect-form") as HTMLFormElement;
const codeInput = document.getElementById("code") as HTMLInputElement;
const connectButton = document.getElementById("connect") as HTMLButtonElement;
const logoutButton = document.getElementById("logout") as HTMLButtonElement;
const userCard = document.getElementById("user-card")!;
const dashboard = document.getElementById("dashboard") as HTMLAnchorElement;
dashboard.href = __MG_DASHBOARD_URL__ + "/dashboard";

function showStatus(message: string, kind: "normal" | "error" = "normal") {
  status.textContent = message;
  status.className = kind === "error" ? "status error" : "status";
}

function showUser(user?: ExtensionUser) {
  if (!user) {
    userCard.hidden = true;
    form.hidden = false;
    logoutButton.hidden = true;
    return;
  }
  userCard.replaceChildren();
  const line = document.createElement("strong");
  line.textContent = `Connected as @${user.username}`;
  const profile = document.createElement("a");
  profile.href = user.profileUrl;
  profile.textContent = "View GitHub profile";
  profile.target = "_blank";
  profile.rel = "noopener noreferrer";
  userCard.append(line, profile);
  userCard.hidden = false;
  form.hidden = true;
  logoutButton.hidden = false;
}

async function send<T>(message: unknown): Promise<ExtensionResponse<T>> {
  try {
    return await chrome.runtime.sendMessage<ExtensionResponse<T>>(message);
  } catch {
    return { ok: false, error: "network" };
  }
}

async function refresh() {
  showStatus("Checking connection…");
  const result = await send<{ connected: boolean; user?: ExtensionUser }>({
    type: "status",
  });
  if (!result.ok) {
    showUser();
    showStatus(
      result.error === "network"
        ? "MergeGuard is unavailable. Check your connection."
        : "Reconnect the extension to continue.",
      "error",
    );
    return;
  }
  if (result.value.connected && result.value.user) {
    showUser(result.value.user);
    showStatus("Pull request permissions are checked by MergeGuard.");
  } else {
    showUser();
    showStatus("Paste a one time code from your MergeGuard dashboard.");
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = codeInput.value.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {
    showStatus(
      "Enter the 43 character one time code from the dashboard.",
      "error",
    );
    return;
  }
  connectButton.disabled = true;
  showStatus("Connecting…");
  void send<{ user: ExtensionUser }>({ type: "connect", code })
    .then((result) => {
      if (!result.ok) {
        const message =
          result.error === "network"
            ? "Could not reach MergeGuard."
            : result.message === "forbidden"
              ? "This extension ID is not allowed by the MergeGuard server. Verify CHROME_EXTENSION_ID."
              : "That code expired or was already used. Generate a new code from the dashboard.";
        showStatus(message, "error");
        return;
      }
      codeInput.value = "";
      showUser(result.value.user);
      showStatus(
        "Connected. Open a GitHub pull request to see its MergeGuard status.",
      );
    })
    .finally(() => {
      connectButton.disabled = false;
    });
});

logoutButton.addEventListener("click", () => {
  logoutButton.disabled = true;
  void send<void>({ type: "logout" })
    .then((result) => {
      showUser();
      showStatus(
        result.ok
          ? "Disconnected from MergeGuard."
          : "The extension disconnected locally. Revoke or reconnect from the dashboard if needed.",
        result.ok ? "normal" : "error",
      );
    })
    .finally(() => {
      logoutButton.disabled = false;
    });
});

void refresh();
