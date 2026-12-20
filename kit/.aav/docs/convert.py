"""Converts a document (PDF, Word, PowerPoint, Excel) to Markdown with MarkItDown.

Called by aav plan with the isolated environment from `aav setup --docs`:
    python -I convert.py check
    python -I convert.py convert <input> <output.md>
Plugins stay off and only local files are read, so nothing goes to the network.
"""
import json
import sys


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "check":
        import markitdown  # noqa: F401
        from importlib.metadata import version
        print(json.dumps({"ok": True, "markitdown": version("markitdown")}))
        return 0
    if len(sys.argv) != 4 or sys.argv[1] != "convert":
        print("usage: convert.py check | convert <input> <output.md>", file=sys.stderr)
        return 2
    from markitdown import MarkItDown
    src, out = sys.argv[2], sys.argv[3]
    md = MarkItDown(enable_plugins=False)
    result = md.convert_local(src)
    text = result.text_content or ""
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    print(json.dumps({"ok": True, "title": result.title, "chars": len(text)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
