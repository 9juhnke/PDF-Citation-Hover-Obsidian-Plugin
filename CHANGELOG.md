# Changelog

## 1.3.1 – 2026-12-14

### Fixed
- Citation popovers could show the entry before the hovered one (e.g. hovering `[208]` showed `[207]`). The plugin now reads the link's visible label from the text layer and starts at the bibliography entry with exactly that label, nearest to the link destination. If that entry isn't in the current column, it checks the next one. Author-year links fall back to the previous behaviour.
- URLs split by the text layer (`https: //arxiv.org/…`) are joined back together (`https://arxiv.org/…`).

## 1.3.0

- Initial public version: citation hover popover, Cmd/Ctrl+hover snippet for section, figure and table links, support for embedded PDFs.
