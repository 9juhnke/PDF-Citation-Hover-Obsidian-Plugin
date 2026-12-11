# PDF Citation Hover

An Obsidian plugin that shows the bibliography entry when you hover over a citation link such as `[53]` in a PDF, much like Zotero's PDF reader does.

## Features

- **Citation links:** Hover over `[53]` and a small popover shows the full reference entry as plain text. You can select it and copy it (right-click → Copy, or Cmd+C).
- **Other internal links:** Hold **Cmd** (Ctrl on Windows/Linux) while hovering over a link to a section, figure or table. A rendered snippet of the target appears. On two-column pages only the relevant column is shown.
- Works in Obsidian's built-in PDF viewer and in PDFs embedded in notes.
- Doesn't modify PDFs, create files or change settings.

## Installation

1. Download this repository as a ZIP (green **Code** button → **Download ZIP**) and unpack it.
2. Copy the files `main.js`, `manifest.json` and `styles.css` into a folder named `pdf-cite-hover` inside your vault:
   `<your vault>/.obsidian/plugins/pdf-cite-hover/`
   (On macOS, press Cmd+Shift+. in Finder to show the hidden `.obsidian` folder.)
3. Restart Obsidian. Then go to **Settings → Community plugins** and enable **PDF Citation Hover**. Restricted mode must be off.

To update, replace the three files and turn the plugin off and on again.

## Requirements and limits

- Obsidian desktop. The plugin is inactive on mobile.
- The PDF must contain internal links for its citations. LaTeX papers built with `hyperref`, most arXiv PDFs and many publisher PDFs have them. Scanned PDFs and PDFs without links show nothing.
- The entry is read from the text layer at the link target. With unusual reference-list layouts the popover can occasionally start one line early or cut an entry short.

## Settings

There is no settings screen. The maximum width of the Cmd+hover snippet is set by `MAX_SNIPPET_W` near the top of `main.js` (default: 720 px).

## Troubleshooting

If nothing appears, open the developer console (Cmd+Option+I on macOS) and look for messages starting with `[pdf-cite-hover]`.

## License

MIT
