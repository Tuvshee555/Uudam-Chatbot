Fonts bundled for server-side rendering (poster PDFs, the corporate catalogue, the trip pages of the bot).

The Noto fonts are from the Noto Project (https://github.com/notofonts); Manrope is Copyright 2019 The
Manrope Project Authors (https://github.com/googlefonts/manrope); Tinos is Copyright 2026 The Tinos Project
Authors (https://github.com/googlefonts/tinos). All are licensed under the
SIL Open Font License 1.1 - see OFL.txt in this folder. Embedding them in generated PDFs is permitted
by that license. They are never served to web pages; the renderers read them from disk and embed
subsets in the PDF.

  NotoSans-Regular.ttf     body text (poster + catalogue)
  NotoSans-Medium.ttf      labels, titles in lists (catalogue)
  NotoSans-Bold.ttf        poster
  NotoSerif-Light.ttf      catalogue display type (headlines, prices, chapter titles)
  NotoSerif-LightItalic.ttf catalogue standfirsts and the cover invitation
  NotoSerif-Regular.ttf    catalogue reading-size serif (contents titles, dates)
  NotoSerif-Italic.ttf     catalogue standfirst lines and the "no price" wording
  Tinos-Regular/Bold.ttf   the contract sent to a customer (the letter widths of Times New Roman)
  Manrope.ttf              the trip pages sent in Messenger (variable, 200-800)

Glyph coverage was checked for the Cyrillic letters used in Mongolian (including Ө ө Ү ү) and the
tugrik sign. tests/catalogue-render.test.ts and tests/trip-page.test.ts re-check it from the font files themselves.
