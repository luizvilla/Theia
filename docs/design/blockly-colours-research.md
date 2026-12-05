# Blockly block colours: research for Q289

Question: the test-sequence palette (one colour per block category, [ADR 0029](../adr/0029-test-sequences-in-blockly.md), [mock-up](test-sequence-blockly.html), frame 27 in [slice-3-storyboards.html](slice-3-storyboards.html)) confuses Luiz. What scheme is easier to read?

Fixed meanings that must hold: **amber = Capture**, **blue = Monitor**, **orange = power**. The app is dark (background about `#1a2321`).

Research date: 2026-12-05. Every claim has a source in the list at the end ([S1] and so on). Contrast and colour-blindness figures were computed for this note (method in "How the numbers were made").

---

## 1. What is wrong with the current palette (measured)

The mock-up uses 7 colours for 7 categories. Measured against `#1a2321`, with white text on the block:

| Block kind | Fill | Edge against background (needs 3:1, [S20]) | White text (needs 4.5:1, [S21]) |
|---|---|---|---|
| Setup check / report | `#3d6d5a` | 2.70 ✗ | 5.94 |
| Power on/off | `#a5532c` | 2.97 ✗ | 5.42 |
| Set a value | `#2c6f9e` | 2.97 ✗ | 5.42 |
| Wait | `#5a6a64` | 2.82 ✗ | 5.71 |
| Loop | `#7a5a1e` | 2.53 ✗ | 6.35 |
| Capture | `#b8860b` | 4.94 | **3.25 ✗** |
| Ask the person | `#4b3d78` | **1.71 ✗** | 9.38 |

Findings:

1. **Colour has two jobs and does both badly.** In the sequence editor, colour is used for the category. In the rest of the app it means a mode (amber Capture, blue Monitor, orange power). "Set a value" is blue, so it reads as Monitor, but it is not a Monitor step.
2. **Two of the fixed meanings fall together for colour-blind users.** In a protan or deutan simulation, orange (power) and amber (capture) are almost the same colour (ΔE 3–7 for the hues as they stand). Power against loop brown is just as close (ΔE 6–7). The same goes for set-a-value blue against ask violet, and setup green against wait grey.
3. **Seven hues is the stated limit, not a safe working number.** Healey found "seven isoluminant colours is the maximum we can display at one time, while still allowing rapid and accurate identification" [S22]. Military design guidance also says no more than five to seven colours [S22]. Our seven are not isoluminant and not chosen for colour-blind viewers, so they work less well than that limit.
4. **No cue besides colour tells the kinds apart.** WCAG 1.4.1 says colour must not be "the only visual means of conveying information" [S19]. Only the text tells a wait from a loop header.
5. **The mock-up says "Blockly's flat renderer", but Blockly has no renderer by that name.** The built-in renderers are geras, thrasos and zelos [S3]. A flat look is a theme plus constants on one of them (section 2).

---

## 2. What Blockly gives us

### Theme API [S1]
- `Blockly.Theme.defineTheme(name, {base, blockStyles, categoryStyles, componentStyles, fontStyle, startHats})`. Apply it with the `theme` option of `inject`, or with `workspace.setTheme()`.
- **blockStyles**: `colourPrimary` (fill, required), `colourSecondary` (shadow blocks), `colourTertiary` ("border or highlight colour"), and `hat` (`"cap"` gives a hat). A block takes a style through `"style"` in JSON or `setStyle()`.
- **categoryStyles**: `colour` only (the toolbox entry).
- **componentStyles**: workspace, toolbox and flyout background and foreground colours, scrollbar, insertion marker, and the cursor and marker colours for keyboard navigation. Anything else is styled with CSS under the theme's class name.
- **startHats: true** puts a hat on every block that has no previous or output connection.
- The docs list built-in accessibility themes: High contrast, Deuteranopia/Protanopia and Tritanopia [S1]. They are published as `@blockly/theme-highcontrast`, `@blockly/theme-deuteranopia` and `@blockly/theme-tritanopia`, v13.5.0 [S11].

### How colour is set
- Give a hue number (`"colour": 160`, `setColour(160)`), a colour name or an RGB value. Without one the block is black [S2].
- A hue is turned into a colour at **HSV saturation 0.45 and value 0.65** by default (`hsvSaturation = 0.45`, `hsvValue = 0.65`, changed with `setHsvSaturation` / `setHsvValue`) [S4]. That is why default Blockly looks muted.
- Without a theme, the shadow colour is "a desaturated version of the main colour" and the border "a darker version" [S2].

### Renderers: what each changes (from source)
| Renderer | Docs say [S3] | What the source shows |
|---|---|---|
| **geras** | "The default renderer", the original | Adds a light path (stroke `colourTertiary`) and a dark path (`colourPrimary` blended 20 % with black) under the main path, which gives an embossed 3-D edge [S6]. |
| **thrasos** | "The recommended renderer": geras with "more even spacing and solid borders" | Overrides only the layout (`RenderInfo`) [S7]. It uses the common path object, which strokes the edge in `colourTertiary` and fills with `colourPrimary` [S5]. |
| **zelos** | "Based on Scratch-3.0 block design" | Value inputs and outputs: **hexagonal for `Boolean`, rounded for Number/String**, or a set `outputShape` (HEXAGONAL / ROUND / SQUARE). Statement blocks use a notch [S8]. Bold field text, `FULL_BLOCK_FIELDS`, start hat 22 × 96 px [S8]. The outline path is filled with `colourTertiary` [S9]. |

⚠ The docs call geras "the default" [S3]. The renderer codelab says "By default, the renderer named 'Thrasos' is used" [S12]. I could not settle which one v13 uses when no renderer is given. It does not matter if OwnStudio always passes `renderer`.

### Constants provider (shape tuning)
- A custom renderer subclasses a built-in one (for example `Blockly.thrasos.Renderer`), overrides `makeConstants_()`, is registered with `Blockly.blockRendering.register(name, cls)`, and is picked with `inject({renderer: name})` [S13].
- The common constants include `NOTCH_WIDTH = 15`, `NOTCH_HEIGHT = 4`, `CORNER_RADIUS = 8`, `TAB_WIDTH = 8`, `TAB_HEIGHT = 15`, `MIN_BLOCK_HEIGHT = 24`, `START_HAT_HEIGHT = 15`, `JAGGED_TEETH_*`, `FIELD_TEXT_FONTSIZE = 11` and others [S10]. A flatter look means a smaller notch and smaller corners, set here.
- `shapeFor(connection)` can return a different notch or tab **based on the connection check** [S14]. Steps that touch the power stage could get their own notch. That is possible, but it is subtle (see proposal 2).

### Hooks for cues other than colour
- **A CSS class per block style.** `BlockSvg.setStyle(name)` adds the style name as a CSS class on the block's SVG group [S15]. So `.os_power > .blocklyPath { stroke-width: 3px }` or `stroke-dasharray` can give each kind its own edge without a custom renderer. (Verified in source only. The docs do not describe it.)
- **Pattern fills.** Core already draws disabled blocks with an SVG `<pattern>` hatch (`blocklyDisabledPattern`) [S10], so a hatch is possible with plain SVG and CSS.
- **Icons on blocks: `field_image`** (`src`, `width`, `height`, `alt`). The `alt` text becomes the ARIA label `image: <alt>` and shows when the block is collapsed [S16]. ⚠ The docs say `src` is a raster image. The source draws it as an SVG `<image>` with `xlink:href` [S17], and core uses SVG data URIs for its own dropdown arrow [S10]. So SVG icons should work, but the docs do not promise it.
- **Hats and caps.** A style's `hat: "cap"`, or `startHats` [S1]. Scratch adds a `"bowler"` hat for definitions and an end shape [S24].

### Blockly accessibility position
- "As of 2026, the Blockly library aims to meet WCAG 2.2 Level AA" [S18]. Keyboard navigation is always on. Screen reader support starts in v13 [S18]. The accessibility pages give **no guidance on block colour or contrast**. Only the theme page mentions colour-vision themes [S1].

---

## 3. How others do it

| Tool | Category colours | Does colour mean more than category? | Shape and icon conventions |
|---|---|---|---|
| **Scratch 3** | 9 core categories (motion, looks, sound, events, control, sensing, operators, variables, My Blocks), plus a list shade of variables and "more" for extensions [S23, S24] | No, colour is category only. Variables and lists are two shades of one hue [S23]. | Hat (`cap`) for event starts, bowler hat for definitions, end caps, C-blocks. Booleans hexagonal, numbers and strings round [S24]. Extension blocks carry an icon (pen, music…) [S25]. |
| **Scratch dark theme** | Same 9 | No | **Dark fill with a coloured edge**: for example motion is fill `#0F1E33`, edge (tertiary) `#4C97FF` [S25]. Colour moves from the fill to the outline, which is what an app on a dark background needs. |
| **Scratch high contrast** | Same 9 | No | Lighter fills (`#80B5FF`…) with dark edges, plus redrawn icons [S26]. |
| **MakeCode** | One per namespace, with defaults: loops `#107c10`, logic `#006970`, math `#712672`, variables `#A80000`, functions `#005a9e`, text `#996600`, arrays `#A94400` [S28] | No | **Every category has an icon as well as a colour** (Font Awesome code points such as loops ``) [S28]. Docs: colour "dramatically impacts the appearance and readability", and reporters are "round or hexagonal" [S27]. A target can turn on `adjustBlockContrast`, which darkens fills until white text is readable [S28]. |
| **MIT App Inventor** | 10 built-in categories [S29] | **Yes, for component blocks**: events take the control colour, methods the procedure colour, getters `#439970`, setters `#266643` [S30]. Colour shows the kind of action, not which component. | Event handlers are C-shaped (not verified from a primary page). |
| **NI TestStand** | n/a (table, not blocks) | n/a | Each step type can "designate an icon", shown beside every step of that type. Otherwise the adapter's icon shows [S31]. ⚠ NI's pages load by script and did not load here; this is from the search-indexed text of [S31]. |
| **Simulink Test, Test Sequence** | n/a | No colour coding described | A hierarchical step table (Step / Transition / Next step cells). Icons only for state and interaction (a `When` decomposition icon, a reorder handle) [S32]. |
| **TyphoonTest IDE** | n/a | n/a | A Python (pytest) code editor with no graphical step kinds [S33]. |
| **LabVIEW** | — | — | ⚠ Not verified: NI's page did not load. LabVIEW is known to show wire data types by colour *and* line style/thickness, but I have no primary citation. |

What the engineering tools have in common: **step kinds are shown with icons and text, not colour**. The kid-oriented block tools use colour for the category, but MakeCode and Scratch extensions add icons, and App Inventor already colours by kind of action.

---

## 4. Accessibility rules that bound the design

- **1.4.1 Use of colour (A)**: colour is not the only means. Pair it with "an icon, a text label, or a pattern" [S19].
- **1.4.3 Contrast (AA)**: text 4.5:1, large text (18 pt, or 14 pt bold) 3:1 [S21]. Block labels are about 11–12 px, so they need 4.5:1.
- **1.4.11 Non-text contrast (AA)**: parts needed to identify a component need 3:1 "against adjacent color(s)". A boundary is needed only when nothing else shows the control [S20]. **On `#1a2321`, a block's fill or its edge must reach 3:1.**
- **The narrow band for white text.** A fill gives ≥3:1 against `#1a2321` *and* ≥4.5:1 with white text only when its relative luminance is between about 0.147 and 0.183. That is a very thin band of mid tones. The ways out are a bright fill with dark text, or a dark fill with a bright edge (Scratch dark).
- **Okabe–Ito** (colour universal design): black `#000000`, orange `#E69F00`, sky blue `#56B4E9`, bluish green `#009E73`, yellow `#F0E442`, blue `#0072B2`, vermillion `#D55E00`, reddish purple `#CC79A7` (grey `#999999` added in R) [S35]. The authors' own advice: "Do not convey information in color only". Show differences in colour *and* shape, use solid against dotted lines, label things directly [S34]. ⚠ The jfly page shows the hex values only as an image. They are quoted here from R's `palette.colors()` source [S35].
- **How many colours:** at most seven isoluminant colours stay quickly identifiable [S22], and fewer once colour-blind viewers count. My CVD check of a 9-colour Okabe–Ito-style set (proposal 3) found 13 close pairs (ΔE < 20).

---

## 5. Three proposals

Common to all three: the **zelos renderer with custom constants** (a smaller notch, corner radius about 4), so reporters show their type by shape (hexagonal for yes/no conditions, round for values). **Setup check is a hat** (`hat: "cap"`) and **Report is an end block** (no next connection). Loops stay C-blocks.

### Proposal 1: Three colours by meaning, everything else neutral, icons for kind (recommended)

Colour is kept for the three app-wide meanings. Every other block is one neutral slate and shows its kind with an icon at the left. Power becomes a **C-block "With the power on"**, so the orange arm runs down the side of every step that runs with the stage live, and power off is the end of the C. The generated Python is already `with board.power():`, and ADR 0029 already lists "while the converter is on".

| Block kind | Fill / text | Edge | Icon | Shape |
|---|---|---|---|---|
| Setup check | slate `#3a4744` / white | `#8fa39c` | checklist | hat |
| Power on/off | **orange `#b84a12`** / white | `#ff8a3d`, 3 px | ⚡ | C-block "With the power on … (off)" |
| Set a value | slate / white | `#8fa39c` | slider | statement |
| Wait | slate / white | `#8fa39c` | clock | statement |
| Loop (repeat, for each, if) | slate / white | `#8fa39c` | ↻ | C-block |
| Capture | **amber `#f2b600` / dark text `#111918`** | darker amber | scope | statement |
| Monitor | **blue `#2f73b8`** / white | `#5aa7ff` | gauge | statement |
| Ask the person | slate / white | `#8fa39c`, dashed | person | statement |
| Instrument / driver step | slate / white | `#8fa39c` | plug (instrument) | statement; a small "no driver: asks" badge as now |
| Report | slate / white | `#8fa39c` | document | end block |

- **Relies on:** colour only for the 3 app-wide meanings, icons for kind, shape for structure (hat, C, end).
- **Measured:** power 3.08:1 against the background, 5.22:1 with white text. Capture 8.78:1 against the background, 9.75:1 with dark text. Monitor 3.27 / 4.92. Slate needs its edge (`#8fa39c` gives 6.04:1). Every pair among power, capture, monitor and slate stays ΔE ≥ 39 under protan, deutan and tritan simulation. Power and capture stay apart because **one is dark and one is bright**, not because of hue.
- **Colour-blind users:** lose nothing that matters. Power is a dark C-arm with ⚡, capture is the one bright block, monitor is mid blue, and the rest is told apart by icon and text.
- **Blockly mechanism:** theme `blockStyles` (4 styles, with `colourTertiary` as the edge) and `hat: "cap"` on setup. Field images (SVG icons with `alt`) as the first field. A CSS class per style for the 3 px power edge and the dashed ask edge [S15]. Zelos constants for the flat shape. No custom renderer code beyond constants.
- **Cost:** one icon set (about 10 SVGs). The power C-block changes the block set (power off is no longer a free block). That is a gain for safety, and Luiz decides.

### Proposal 2: Scratch-dark, a coloured edge on a dark fill, with edge style for "touches the power stage"

Follows Scratch's own dark theme [S25]. Every block has a dark fill tinted towards its family, and the colour sits on the outline. There are four families. The edge **style** carries the safety meaning.

| Block kind | Fill | Edge colour | Edge style | Icon |
|---|---|---|---|---|
| Setup check | `#202b29` | slate `#8fa39c` | 1.5 px solid | checklist (hat) |
| Power on/off | `#3a1f12` | orange `#ff8a3d` | **3 px solid, double** | ⚡ |
| Set a value | `#202b29` | slate | 1.5 px solid; **3 px orange left bar when inside power** | slider |
| Wait | `#202b29` | slate | 1.5 px solid | clock |
| Loop | `#202b29` | slate | 1.5 px solid | ↻ (C-block) |
| Capture | `#33280a` | amber `#f2b600` | 2 px solid | scope |
| Monitor | `#0f2033` | blue `#5aa7ff` | 2 px solid | gauge |
| Ask the person | `#202b29` | slate | **dashed** | person |
| Instrument / driver step | `#202b29` | slate | 1.5 px solid | plug |
| Report | `#202b29` | slate | 1.5 px solid | document (end) |

- **Relies on:** edge colour plus edge style plus icon. All text is white on near-black (≥14.5:1). Every edge is ≥6:1 against the background.
- **Colour-blind users:** the orange and amber edges come close under deutan simulation (ΔE about 18), so power is told by its **thicker double edge** and ⚡, not its hue.
- **Blockly mechanism:** theme (`colourPrimary` dark, `colourTertiary` bright). Zelos draws its outline in `colourTertiary` [S9]. Thrasos and common stroke the edge in `colourTertiary` [S5]. Edge widths and dashes come from CSS on the per-style class [S15]. The "inside power" bar needs the C-block of proposal 1, or a custom path object.
- **Cost:** it looks calm and matches the dark app, but blocks lose mass, so the canvas reads less at a glance. A thin coloured edge carries less weight than a fill (Okabe and Ito: thicker lines are easier to tell apart [S34]).

### Proposal 3: Keep one colour per category, re-chosen, with icons on every block

The smallest change: still one hue per kind, but taken from an Okabe–Ito-based set. Blue goes only to Monitor, so "set a value" moves to violet. Each block gets an icon, as in MakeCode [S28].

| Block kind | Fill | Text | Icon |
|---|---|---|---|
| Setup check | green `#2e7d5b` | white | checklist (hat) |
| Power on/off | orange `#b84a12` | white | ⚡ |
| Set a value | violet `#5b4fa8` | white | slider |
| Wait | slate `#4a5754` | white | clock |
| Loop | slate `#4a5754` | white | ↻ (C-block) |
| Capture | amber `#f2b600` | dark | scope |
| Monitor | blue `#2f73b8` | white | gauge |
| Ask the person | reddish purple `#a8457f` | white | person |
| Instrument / driver step | teal `#00796b` | white | plug |
| Report | green `#2e7d5b` | white | document (end) |

- **Relies on:** hue, with icons as the backup.
- **Measured:** 13 pairs fall below ΔE 20 under CVD simulation. Setup green against instrument teal is ΔE 12 even for normal vision. Set-a-value violet against monitor blue is ΔE 7 for deutans, and ask against instrument is ΔE 6. Set a value, wait, ask and instrument fills are below 3:1 against the background, so they need edges.
- **Colour-blind users:** fall back entirely on the icons. The palette then only adds noise.
- **Blockly mechanism:** theme `blockStyles` and `categoryStyles`, plus field images.
- **Cost:** it keeps the problem Luiz named: eight colours to learn, and colour still means two things.

---

## 6. Recommendation

**Proposal 1.** It is the only scheme where colour means the same thing in the sequence editor as in the rest of OwnStudio (amber Capture, blue Monitor, orange power). It holds up under every colour-vision simulation, because power and capture differ in lightness and every other kind has an icon. It also matches how engineering tools show step kinds (TestStand: an icon per step type [S31]). The power C-block makes "the stage is live here" a visible region, not two loose blocks. Proposal 2's edge-style idea (dashed for ask the person) can be borrowed. A quick next step is to redraw frame 27 in proposal 1 and show it to Luiz next to the current one.

---

## How the numbers were made
- Contrast: WCAG 2.x relative luminance and contrast ratio, computed in Python for each hex value against `#1a2321`, white and `#111918`.
- Colour blindness: Machado et al. (2009) severity-1.0 matrices for protanopia, deuteranopia and tritanopia, applied in linear sRGB. Differences are CIELAB ΔE76, and "close" means ΔE < 20. The matrices come from the published paper as commonly reproduced; I did not re-fetch the paper in this session ⚠.

## Not verified from a primary source
- Which renderer Blockly v13 uses by default (the docs and the codelab disagree) [S3, S12].
- SVG as a `field_image` source: it works in the source code, but the docs say raster [S16, S17].
- The TestStand icon behaviour comes from NI's search-indexed page text, because the page itself loads by script [S31].
- LabVIEW wire conventions and App Inventor event block shapes: no primary source loaded.
- The Okabe–Ito hex values come from R's source, not the original page (which shows them as an image) [S34, S35].

## Sources
- [S1] Blockly themes: https://docs.blockly.com/guides/configure/web/appearance/themes
- [S2] Blockly block colour: https://docs.blockly.com/guides/create-custom-blocks/block-colour
- [S3] Blockly renderers overview: https://docs.blockly.com/guides/create-custom-blocks/renderers/overview
- [S4] `core/utils/colour.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/utils/colour.ts
- [S5] `core/renderers/common/path_object.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/common/path_object.ts
- [S6] `core/renderers/geras/path_object.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/geras/path_object.ts
- [S7] `core/renderers/thrasos/renderer.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/thrasos/renderer.ts
- [S8] `core/renderers/zelos/constants.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/zelos/constants.ts
- [S9] `core/renderers/zelos/path_object.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/zelos/path_object.ts
- [S10] `core/renderers/common/constants.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/renderers/common/constants.ts
- [S11] npm `@blockly/theme-deuteranopia`, `-tritanopia`, `-highcontrast`: https://www.npmjs.com/package/@blockly/theme-deuteranopia , https://www.npmjs.com/package/@blockly/theme-tritanopia , https://www.npmjs.com/package/@blockly/theme-highcontrast
- [S12] Blockly custom renderer codelab, "Observe the built-in renderers": https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/docs/docs/codelabs/custom-renderer/observe-the-built-in-renderers.mdx
- [S13] Custom renderers, basic implementation: https://docs.blockly.com/guides/create-custom-blocks/renderers/create-custom-renderers/basic-implementation/
- [S14] Custom renderers, connection shapes: https://docs.blockly.com/guides/create-custom-blocks/renderers/create-custom-renderers/connection-shapes/
- [S15] `core/block_svg.ts` (`setStyle` adds the style name as a class): https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/block_svg.ts
- [S16] Image field: https://docs.blockly.com/guides/create-custom-blocks/fields/built-in-fields/image/
- [S17] `core/field_image.ts`: https://github.com/RaspberryPiFoundation/blockly/blob/main/packages/blockly/core/field_image.ts
- [S18] Blockly accessibility principles: https://docs.blockly.com/guides/design/accessibility/ ; screen reader support: https://docs.blockly.com/guides/configure/screen-reader/
- [S19] WCAG 2.2 Understanding 1.4.1 Use of Color: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
- [S20] WCAG 2.2 Understanding 1.4.11 Non-text Contrast: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
- [S21] WCAG 2.2, 1.4.3 Contrast (Minimum) and "large scale": https://www.w3.org/TR/WCAG22/#contrast-minimum
- [S22] Healey, "Choosing Effective Colours for Data Visualization", UBC TR-96-10 / IEEE Vis '96: https://www.cs.ubc.ca/tr/1996/tr-96-10 (PDF: https://www.cs.ubc.ca/sites/default/files/tr/1996/TR-96-10_0.pdf)
- [S23] scratch-gui default theme: https://github.com/scratchfoundation/scratch-gui/blob/develop/src/lib/themes/default/index.js
- [S24] scratch-blocks `src/blocks/vertical_extensions.ts`: https://github.com/scratchfoundation/scratch-blocks/blob/develop/src/blocks/vertical_extensions.ts
- [S25] scratch-gui dark theme: https://github.com/scratchfoundation/scratch-gui/blob/develop/src/lib/themes/dark/index.js
- [S26] scratch-gui high-contrast theme: https://github.com/scratchfoundation/scratch-gui/blob/develop/src/lib/themes/high-contrast/index.js
- [S27] MakeCode, defining blocks: https://makecode.com/defining-blocks
- [S28] pxt `pxtlib/toolbox.ts`: https://github.com/microsoft/pxt/blob/master/pxtlib/toolbox.ts
- [S29] App Inventor block colours `blockColors.js`: https://github.com/mit-cml/appinventor-sources/blob/master/appinventor/blocklyeditor/src/blockColors.js
- [S30] App Inventor `blocks/components.js`: https://github.com/mit-cml/appinventor-sources/blob/master/appinventor/blocklyeditor/src/blocks/components.js
- [S31] NI TestStand, General tab, Step Type Properties: https://ni.com/docs/en-US/bundle/teststand-api-reference/page/tsref/general-tab-step-type-properties-dialog-box.html
- [S32] MathWorks Simulink Test, Test Sequence Editor: https://www.mathworks.com/help/sltest/ug/test-sequence-editor.html
- [S33] Typhoon HIL, TyphoonTest IDE: https://typhoon-hil.com/documentation/typhoon-hil-software-manual/concepts/typhoontest_ide.html
- [S34] Okabe & Ito, Color Universal Design: https://jfly.uni-koeln.de/color/
- [S35] R `grDevices/R/palettes.R` (Okabe-Ito values): https://github.com/wch/r-source/blob/trunk/src/library/grDevices/R/palettes.R
