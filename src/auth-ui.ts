// 带「Set API Key」按钮的通知 (VS Code 胶水层)。
import * as vscode from "vscode";
import { TOKENS_URL, type KeyCheckReport } from "./api/auth";
import { AuthNotice } from "./auth-notice";

const SET_KEY = "Set API Key";
const OPEN_TOKENS = "Open Token Page";

export async function showKeyReport({ level, message, offerKey }: KeyCheckReport): Promise<void> {
  const show = level === "error" ? vscode.window.showErrorMessage : level === "warning" ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
  const pick = await show(message, ...(offerKey ? [SET_KEY, OPEN_TOKENS] : []));
  if (pick === SET_KEY) await vscode.commands.executeCommand("animark.setApiKey");
  else if (pick === OPEN_TOKENS) await vscode.env.openExternal(vscode.Uri.parse(TOKENS_URL));
}

export const authNotice = new AuthNotice((message) => void showKeyReport({ level: "error", message, offerKey: true }));
