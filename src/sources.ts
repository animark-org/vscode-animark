import * as vscode from "vscode";
import { extractDslBlocks } from "./dsl-blocks";

export const ANIMARK_LANGUAGE_ID = "animark";

export function isAnimarkDoc(doc: vscode.TextDocument): boolean {
  return doc.languageId === ANIMARK_LANGUAGE_ID;
}

export function isMarkdownDoc(doc: vscode.TextDocument): boolean {
  return doc.languageId === "markdown" || doc.languageId === "mdx";
}

/** 预览绑定的源: 整个 .animark 文件, 或 Markdown 中的第 N 个 animark 围栏块 */
export interface PreviewTarget {
  uri: vscode.Uri;
  blockIndex?: number;
}

export interface ResolvedSource {
  dsl: string;
  /** DSL 第 1 行在文档中的 0-based 行号 */
  lineOffset: number;
  title: string;
}

export function resolveSource(doc: vscode.TextDocument, blockIndex: number | undefined): ResolvedSource | undefined {
  const name = doc.uri.path.split("/").pop() ?? "untitled";
  if (blockIndex === undefined) {
    return isAnimarkDoc(doc) ? { dsl: doc.getText(), lineOffset: 0, title: name } : undefined;
  }
  const block = extractDslBlocks(doc.getText())[blockIndex];
  return block ? { dsl: block.dsl, lineOffset: block.contentStartLine, title: `${name} #${blockIndex + 1}` } : undefined;
}
