#!/usr/bin/env bash
#
# PreToolUse guard for Strobe Guard.
#
# Blocks writes under apps/ that draw to a canvas directly (getContext,
# fillRect, putImageData, drawImage). Every flashing pixel must go through
# compositor.add so the meter, the shared flash budget and the area accounting
# all see the same composited output. See template-architecture.md.
#
# Reads the Kiro tool-input JSON from stdin.
# Exit 2 blocks the tool call and sends stderr to the agent; 0 allows it.

set -euo pipefail

exec node -e '
let raw = "";
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.exit(0); // Unreadable input: do not block.
  }

  const input = payload.tool_input ?? payload.toolInput ?? payload;
  const path = String(input.path ?? input.file_path ?? input.filePath ?? "");

  // Only app code is guarded; the shared core owns the canvas.
  if (!/(^|\/)apps\//.test(path)) process.exit(0);

  // Kiro write tools send the new content as content/text; edit tools may
  // send it as newStr. Check whichever fields are present.
  const content = ["content", "text", "newStr", "new_str", "newString", "file_text"]
    .map((key) => input[key])
    .filter((value) => typeof value === "string")
    .join("\n");

  if (/\b(getContext|fillRect|putImageData|drawImage)\b/.test(content)) {
    process.stderr.write(
      "Flashing must go through compositor.add, see template-architecture.md\n"
    );
    process.exit(2);
  }

  process.exit(0);
});
'