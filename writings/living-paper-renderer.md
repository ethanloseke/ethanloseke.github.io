---
title: "How the Living Paper renderer works"
author: "Ethan Allen Loseke"
date: 2026-12-22
type: note
canonical: "https://ethanloseke.github.io/writings/living-paper-renderer/"
tags: ["webgl2", "procedural textures", "handwriting synthesis", "rendering"]
summary: "A short tour of the zero-dependency WebGL2 renderer behind this site - procedural crinkled paper, physically motivated marker and ballpoint ink, and handwriting compiled into pen strokes that draw themselves in real time."
---

# How the Living Paper renderer works

This site is a single HTML file with no libraries. Everything you see on the human version - the paper, the creases, the ink - is generated in your browser when the page loads.

## The paper

The sheet starts as a height field. Broad sine waves and fractal noise give it the gentle cockle of real construction paper, then a handful of folds are added using a rounded-ridge crease profile, so creases soften into flat facets instead of forming sharp mathematical lines. A layer of pressed cellulose fibres and felt "tooth" sits on top.

From that height field the renderer derives a normal map, a crease-wear map and a small in-plane warp, so ink appears to ride over the bumps instead of floating above them. The heavy per-pixel work is split across several CPU cores with Web Workers.

## The ink

Two kinds of ink are modelled:

- **Permanent marker** soaks into the fibres. Each stroke carries a varying ink load, pools where the nib lingers, and lightens as the felt tip lifts off the paper.
- **Ballpoint pen** sits on top and slightly presses into the sheet, so a raking light catches the groove.

The fragment shader lights the result with a matte, rough diffuse model and a moving desk lamp that follows your cursor.

## The handwriting

Every heading and paragraph is laid out from hand-designed single-stroke letterforms, with alternate shapes for common letters. Variation lives at the level of the line and the word - a consistent slant and size that drift slowly - so it reads like a practiced hand rather than random jitter. The strokes are then drawn incrementally, which is why the page writes itself out as you scroll.

## For agents

The canvas is unreadable to most software, so the same content is published as plain HTML, markdown (`llms.txt`, `llms-full.txt`, one `.md` per writing), structured JSON, and an MCP server with search and citation tools.

## Cite

Loseke, E. A. (2026). How the Living Paper renderer works. https://ethanloseke.github.io/writings/living-paper-renderer/

```bibtex
@misc{loseke2026how,
  author    = {Loseke, Ethan Allen},
  title     = {{How the Living Paper renderer works}},
  year      = {2026},
  month     = {12},
  url       = {https://ethanloseke.github.io/writings/living-paper-renderer/},
  note      = {Note}
}
```
