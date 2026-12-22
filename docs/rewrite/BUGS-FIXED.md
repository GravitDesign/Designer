# Bugs in the old app that the new app fixes

Each entry: how to reproduce, old behaviour, new behaviour, and the test that
covers it. Parity tests that diverge because of a fix name the entry id
(`BUG-NNN`) in their exception list.

## BUG-001 HarfBuzz wrapper writes past its buffer and leaks memory

Old code: the HarfBuzz wrapper in chunk.vendor.js (around module 838),
`setVariations`, `getGlyphs` and the string helpers.

- Reproduce: shape text with a variable font and set font variations (the
  text inspector's variation axes), with more than two axes.
- Old: `setVariations` allocated `8 * variations.length` bytes, but
  `variations` is an object, so the length is undefined and wasm got
  malloc(0); the loop then wrote 8 bytes per axis past that block into
  whatever followed it on the HarfBuzz heap. The feature struct passed to
  hb_shape and the temporary strings for tag and language lookups were
  never freed, so every shape call leaked a little heap.
- New: allocates 8 bytes per axis and frees the block, the feature struct
  and the temporary strings after use. HarfBuzz receives the same values,
  so shaping output is unchanged and no parity scenario differs.
- Test: src/engine/text/fonts/harfbuzz.test.ts, "BUG-001: HarfBuzz
  variations memory" (fails with the old size formula). The leaks have no
  observable output; they are covered by review only.

## BUG-002 Radial gradient center is lost on reload

Old code: chunk.vendor.js module 158 (GRadialGradient), lines 33135-33148.

- Reproduce: import an SVG, PDF or Sketch file with an off-center radial
  gradient (the importers set the center through the constructor), or open
  parity/corpus/files/fills-gradients.gvdesign, whose second radial fill
  is centered at 0.3/0.7. Save and open the file again, or copy and paste
  the shape.
- Old: _serializeToBlob writes a center other than 0.5/0.5 as `_cx`/`_cy`,
  but _deserializeFromBlob reads `cx`/`cy`, which nothing writes. Every
  load (and every paste, which goes through the same blob) resets the
  center to 0.5/0.5, and the next save drops it from the file for good.
- New: reads `_cx`/`_cy`, and still accepts `cx`/`cy` when `_cx`/`_cy` are
  missing. It writes exactly what the old app writes, so files stay
  compatible both ways: the new app reads old files with their center, and
  the old app still opens new files (and loses the center there, as
  before).
- Test: src/engine/style/gradient.test.ts, "BUG-002: keeps a moved center
  through save and load" (fails with the old reader: expected 0.5 to be
  0.2).
- Parity exceptions (each `.fixed` file equals the old output except that
  the center is restored):
  - engine-model/colors/gradients: radial.roundTrip keeps `_cx`/`_cy`,
    radialCenterRoundTrip.after is drawn at 20% 90%.
  - corpus/fills-gradients/document, corpus/fills-gradients/resave and
    compat/fills-gradients/roundtrip: the 0.3/0.7 gradient keeps
    `"_cx":0.3,"_cy":0.7`. The compat cross-app test (new app saves, old
    app opens) still matches the old expected file.
  - io-export-svg/corpus/fills-gradients, io-export-pdf/corpus/fills-gradients
    and io-export-bitmap/corpus/fills-gradients: the exported gradient is
    centered at 0.3/0.7. The old app gives the same hashes when the file's
    `_cx`/`_cy` are renamed to the `cx`/`cy` its reader expects.
  - Not ported yet, will need a `.fixed` file from the new app's output:
    corpus/fills-gradients render-light, render-dark, preview and bitmap,
    platform/gvthumb/corpus/fills-gradients and
    import-export/corpus/fills-gradients (listed in exceptions.ts).

## BUG-003 An empty annotation loses its meta properties on load

Old: public/chunk.vendor.js:235463-235468 (module 1035, GEmptyAnnotation `_handleChange`, Restore branch). Port: next/src/engine/scene/annotations/empty-annotation.ts.

Reproduce: deserialize `{"@": "ann", "text": "T", "uid": "u", "name": "N", "rsv": true}` and read the properties back, or open a file that contains an "ann" annotation, then save it again.

Old: restore called `restoreProperties(blob, GEmptyAnnotation.MetaProperties, ...)`. GEmptyAnnotation never had a MetaProperties static (GNode.inherit copies statics only from GSceneNode and GNode), so nothing was restored. A loaded "ann" came back with the defaults (text, uid, name, seq, rsv, rmd, loc, typ, email, read and the rest all lost), and the next save wrote only "@" and "@id".

New: restore uses Annotation.MetaProperties and the annotation restore action, like the text and collaborative text annotations. Store was always right, so the new app writes the same keys as the old app, and the old app opens the new app's files exactly as it opens its own (it still drops the values on load). Since restore now sets `vis`, loading an "ann" saved with `vis: false` would have hit the old `_updateVisibility`, which throws because a scene node has no `_requestInvalidation`. While restoring, the port only sets or clears the Hidden flag instead. Changing `vis` outside a restore still throws, as before.

Test: special-annotations.test.ts, "BUG-003: keeps its meta properties through save and load", "BUG-003: loads a hidden one without throwing" and "BUG-003: loads one with a uid and no read list". annotations-probe.test.ts replaces the old fixture's "empty" section (restored, saved, savedKeys) with the restored values. With the old restore, the first test and the three probe checks fail. Without the restore guard, the hidden-annotation test fails with a TypeError.

Parity exceptions: none (parity/exceptions/BUG-003.json lists no scenarios). No recorded scenario restores an "ann" that has meta properties set: engine-model/nodes/defaults-restored restores a bare `{"@": "ann"}`, which gives the defaults either way, and editor-tools/annotations/untooled-types builds its "ann" in the page instead of loading it.

## BUG-005 A ready shape without handles can't be saved

Old code: chunk.vendor.js module 530 (GSimpleShape), _handleChange store
branch, lines 75182-75190 (the throw is at 75187).

- Reproduce: activate the ready-shape tool with a shape that has no
  handles (Rectangle, Oval, Right Triangle, Diamond, Regular Pentagon,
  Heptagon, Decagon, Dodecagon or Minus from the catalogue, module 1542)
  and drag it onto the canvas, then use File > Download File. The toolbar's
  ready-shapes menu that does this (GToolbar.createSimpleShapesMenu) is
  only reached through a "simpleshape" tool category that no tool entry
  has, so in the shipped app it takes the menu's own code:
  `activateTool(GSimpleShapeTool, icon, true)` and `getActiveTool().init(def)`.
- Old: store loops over `_annotationsParamVals.length`, which is null for
  a shape without handles, and throws "Cannot read properties of null
  (reading 'length')". Node.serialize fails, so no file is downloaded and
  the document can't be saved at all (data loss). Copy, paste and
  duplicate go through the same store and fail too. Shapes with handles
  (Triangle, Rounded Rectangle and the others) save fine.
- New: a shape without handles stores `"apv":"[]"`, the same key with an
  empty list. The other keys (`ssn`, `icn`, `pvp`) are unchanged. Both
  restores read `"[]"` as an empty list (the old one checks only that
  `apv` is set), which draws the same shape as null because a shape
  without handles has no parameters. Checked both ways: a file the new
  app saved with Rectangle, Oval and Minus reopens with the same shapes and
  the same blobs in the new app and in the old app, and the old app can
  then save that file again (its store now finds a list).
- Test: src/engine/scene/simple-shape.test.ts, "saves a ready shape
  without handles with an empty list and restores it (BUG-005)" (fails
  with the old store: TypeError: Cannot read properties of null (reading
  'length')).
- Parity exceptions: none. No recorded scenario contains a ready shape
  without handles, because the old app can't save one: the
  corpus/shapes-ready file leaves them out (parity/corpus/documents.ts),
  and engine-model/nodes/defaults-restored still records `"<throws>"` for
  the blob of a bare restored Ready Shape, which fails earlier, on the
  missing processor.

## BUG-004 GAdjustMultiEffect loses its dot screen, sepia and blur settings on save

Old code: chunk.vendor.js module 535 (GMultiEffect `_handleChange`), used by module 1027 (GAdjustMultiEffect).

Reproduce: create a GAdjustMultiEffect, set `GGLSepiaEffect&shp` to `{ amount: 0.9 }` and `GGLBlurEffect&shp` to `{ radius: 12, clip: true }`, serialize it and deserialize the result.

Old: GMultiEffect stores and restores only its own table, fxP and fxN (written as `{}`, because the deep copy of the defaults turned null into `{}`). The effect is saved as `{"@":"adjustMultiEffect","fxP":{},"fxN":{}}` whatever its settings are, and comes back with the defaults (sepia 0.5, blur radius 5). GColorAdjustMultiEffect overrides the handler and stores its prefixed properties, so only GAdjustMultiEffect is affected. The old inspector has no entry for GAdjustMultiEffect (selecting an element that has one throws "Invalid effect/class"), so the settings can only come from the API or a file.

New: MultiEffect also stores and restores the class's `<effect>&<property>` properties (the sub-effect properties register() adds), each only when it differs from its default, as GColorAdjustMultiEffect does. fxP and fxN are still written as `{}`, so an effect with default settings is saved exactly as before. Restoring sets the values through setProperties, which hands them to the dot screen, sepia and blur effects. Files from the old app have none of the keys and open with the defaults, as before. The old app opens a file from the new app: its restore reads only fxP and fxN and ignores the extra keys, so the effect gets the defaults there (checked in the old app: the blob with `GGLSepiaEffect&shp` and `GGLBlurEffect&shp` deserializes without error, has the default settings and is saved again without the keys).

Test: next/src/engine/style/effects/gl-backed-effects.test.ts, "stores the changed effect settings and restores them into the effects" and "opens the old app's blob with the default settings".

Parity exceptions: next/parity/exceptions/BUG-004.json (engine-model/styles/effects-catalogue: the GAdjustMultiEffect blob has the two changed keys).

## BUG-006 SVG import fails on elements named like built-in object members

Old code: the canvg fork in chunk.vendor.js module 1391, CreateElement.

- Reproduce: import (open, place or paste) an SVG that contains an element
  whose local name is a member of Object.prototype, for example
  `<constructor/>` or `<toString/>` (custom namespaces and generated SVGs can
  contain such names).
- Old: the element table was read with a plain property lookup, so the
  name found Object or Object.prototype.toString instead of the "unknown
  element" placeholder; the import then threw ("child.toScene is not a
  function" / "ElementClass is not a constructor") and nothing was
  imported.
- New: only the element table's own names count; any other name gets the
  unknown-element placeholder like every other unknown tag, and the rest of
  the SVG imports normally.
- Test: src/io/import/svg/svg-parser.test.ts, "BUG-006: element names that
  are built-in object members" (both cases fail with the old lookup).
- Parity exceptions: none. No recorded scenario contains such an element.

## BUG-007 Vector textures drop out of exports after the view painted them

Old location: chunk.vendor.js module 14, GPaintCanvas._convertImage (lines
5054-5075), reached from GPaintCanvas.createTexture (the "pattern couldn't
have been created" warning, line 4476) and drawImage.

Reproduce: open a document with a vector texture fill (a texture pattern
built from nodes, such as the star tile in the corpus file
fills-textures.gvdesign) so that the view paints it, then export the page as
PNG, JPEG, SVG or PDF, or render it with GElement.toBitmap.

Old: the texture pattern caches the bitmap of its nodes the first time it is
painted. When the view paints it, that happens inside a render pass, so the
bitmap's canvas belongs to the command recorder and the bitmap hands out the
recorder's canvas object instead of the real canvas. _convertImage swapped
that object for the real canvas when it was given a recorded paint canvas,
but not when it was given a bitmap. A recorder resolved it later at replay,
so the view itself looked right, but every plain canvas rejected it:
createPattern threw, createTexture returned no pattern, and the fill was
left out. From then on the texture was missing from toBitmap, the bitmap,
SVG and PDF exports, for as long as the cached bitmap lived. Whether an
export showed the texture depended on whether the view had painted it first.

New: _convertImage returns the bitmap's real canvas, the same as for a
paint canvas, so a texture shows up in exports regardless of what the view
painted before. The rest of the recorder emulation stays (the RecorderCanvas
stand-in and RenderScheduler.isRecordedCanvas, which only served this case,
are gone). Saved files are not affected.

Test: next/src/engine/paint/paint-canvas.test.ts, "bitmaps of recorded
canvases": a bitmap made during a render pass gives a pattern of its real
canvas on a plain canvas without the warning, and draws there. Both tests
fail with the old behaviour (the stand-in gives no pattern and logs the
warning; drawImage throws).

Parity exceptions: next/parity/exceptions/BUG-007.json. No scenario enabled
for the new app shows the difference yet, because the new app has no view
(nothing paints in a render pass). Pending, to get .fixed files once they are
enabled: corpus/fills-textures/bitmap (the star tile is an empty cream
square in the old output) and import-export/corpus/fills-textures (PNG,
JPEG, SVG and PDF exports without the star). The preview, the canvas renders
and the gvthumb thumbnail show the star in the old output and need nothing.

## BUG-008 EPS/PS files with JPEG images can't be imported

Old code: server.js (no cross-origin isolation headers); the page side of
the JPEG handshake in chunk.vendor.js module 1404, GEPSParser jpeg (lines
251237-251270); the worker side in public/pscore.js, PSCore
waitForResponse and the DCTDecode filter.

- Reproduce: import (open or place) an EPS/PS file whose image data goes
  through DCTDecode, for example an image dict with `/DataSource currentfile
  /ASCII85Decode filter /DCTDecode filter`.
- Old: the PostScript worker can't decode JPEGs, so it asks the page and
  blocks in Atomics.wait on a SharedArrayBuffer until the page answers. The
  old server sent no COOP/COEP headers, so the page had no
  SharedArrayBuffer and every JPEG failed at once with the "Parts of the
  EPS file aren't supported..." message: error "02" and no image when the
  data isn't a JPEG the image reader accepts, error "0" and an all-black
  image of the right size for a real JPEG (image-dct-rgb.eps). With
  SharedArrayBuffer the handshake was broken too: the page signalled with
  Atomics.wake, which browsers have removed, so it threw and the worker
  slept until its 300-second timeout; the page told a size request by a
  byte view of length 2, which the 8-byte size area never has, so it wrote
  pixels where the size belonged; and the worker asked for as many bytes
  as its reader guessed (width x height for a gray image), so gray and
  CMYK images got the first part of the RGBA bytes instead of their
  samples.
- New: the server (and with it the Electron app's embedded server) sends
  `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: credentialless`, so the page and its
  workers are cross-origin isolated. credentialless rather than
  require-corp, so cross-origin images and fonts without CORS headers still
  load. Chromium supports it since 96 (Electron 45 runs Chromium 156 and is
  isolated), Firefox since 119; Safari ignores credentialless, so there the
  page is not isolated and JPEGs in EPS files still report error "02" as
  before. The handshake (src/workers/ps/jpeg.ts) names its request kind:
  the worker asks for the size, then for width x height RGBA pixels; the
  page answers with Atomics.notify, also when the browser can't decode the
  image (size 0 x 0, which the worker reports as error "02"). DCTDecode
  then delivers the JPEG's own components (gray, RGB or CMYK, read from
  the frame header) like PostScript does. The imported image equals the
  browser's decode of the JPEG pixel for pixel, and equals the old app's
  result for the same JPEG placed as a bitmap. A CMYK JPEG arrives as the
  browser's RGB turned back into CMYK without black, which the app's CMYK
  profile then converts; its colors can differ from the browser's view of
  the JPEG.
- Test: src/io/import/eps/eps-jpeg-import.test.ts runs EPSImport with the
  interpreter in a worker thread against Chromium-decoded pixels of RGB,
  gray and CMYK JPEG fixtures and the parity fixture filter-dct-file.ps
  (all four hang with the old code; with only Atomics.wake fixed, gray,
  CMYK and the undecodable JPEG still fail). The handshake on each side:
  src/workers/ps/jpeg.test.ts and the "EPSParser.jpeg" tests in
  src/io/import/eps/eps-parser.test.ts (fail with the old code).
  server/cross-origin-isolation.test.ts checks the headers on every kind
  of response. The interpreter recordings of filter-dct-file.ps and
  fixture-image-dct.eps get `.fixed.json` versions that differ from the
  old worker's only in the jpeg calls (checked by
  interpreter.recorded.test.ts).
- Parity exceptions: io-import-pdf-eps/eps/image-dct-rgb-eps (fixture
  image-dct-rgb.eps, an RGB JPEG photo next to a red square). The old app
  reports the "Parts of the EPS file aren't supported..." message (error
  "0") and leaves an all-black 80 x 60 image where the photo goes; the
  `.fixed` output has the decoded photo and no message, and the rest of
  the group is the same. io-import-pdf-eps/eps/filter-dct-file-ps embeds
  bytes no browser decodes and still ends with error "02" and an empty
  group in both apps; io-import-pdf-eps/eps/image-dct-eps and
  import-export/import/open/eps-image-dct.eps.state stop at ASCIIHexDecode,
  which the worker lacks, before the JPEG.

## BUG-130 Port in use: the friendly error box never shows

Old code: electron-main.js (the port-in-use handler) and routes/ws.js (the
license WebSocket server attached to the same HTTP server).

- Reproduce: start the desktop app while another program listens on
  127.0.0.1:47823 (the fixed port since #6).
- Old: the license WebSocket server re-emitted the listen error on itself,
  where nothing listened, so it became an uncaught exception in the main
  process. Electron showed "A JavaScript error occurred in the main
  process", no window opened, the process kept running and held the
  single-instance lock, so the next start did nothing either. The app's
  own EADDRINUSE handler, which shows a readable message and quits, never
  ran.
- New: the new server has no license WebSocket server (it refuses
  upgrades), and electron/main.ts no longer re-throws the error, so the
  handler runs: a "Port 47823 is already in use..." box, then the app
  quits with code 0.
- Test: parity electron/port-in-use (new app, expected
  `port-in-use.fixed.json`: exit code 0, the showErrorBox event with that
  text, will-quit). It fails with the re-throwing listener back in place.
- Parity exceptions: electron/port-in-use. The .fixed file is the new
  app's recorded output; the old expected file records the uncaught
  exception box, a process that has to be killed and no will-quit.

## BUG-009 A painting error leaves the render phase on and the view stops repainting

Old code: chunk.vendor.js module 663, _paintAndRenderInternal (93530-93568,
scene.paint outside the try); module 103, tryRunRendering (25480-25489) and
render (the job registered at 25683 and only removed at 26022).

- Reproduce: make any element's paint throw (a bug in an effect, a broken
  shape), for example by patching an element's paint to throw, and let the
  view repaint. Then change anything and watch the view.
- Old: the tile renderer called scene.paint outside its try. An exception
  of the painting code left paintAndRender with the render phase still on,
  so every later repaint only queued or logged "render phase render,
  waiting" and thumbnails (page and symbol previews, which go through
  tryRunRendering while a render phase runs) queued forever. Only canvas
  errors (thrown at replay, inside the try) took the clean path. In
  tryRunRendering, a painting error also left the phase on, and a canvas
  error at replay cleared the render parameters and left its render job
  registered, so every later tryRunRendering went into the queue and never
  ran.
- New: the tile renderer finishes the canvas and the render phase in a
  finally and treats every painting error like the old canvas errors: it
  logs "Render error at canvas N:...", cleans up, calls back with
  (null, true, false) and goes on with the next request. tryRunRendering
  ends the render phase on any error, keeps the render parameters, leaves
  no job behind and starts the next queued rendering before it rethrows the
  error.
- Test: src/engine/paint/tile-cache.test.ts, "fails the tile on other
  painting errors and keeps painting afterwards (BUG-009)", and
  src/engine/paint/render-scheduler.test.ts, "ends the render phase on a
  canvas error in tryRunRendering and keeps rendering (BUG-009)" and "ends
  the render phase when the painting code itself throws (BUG-009)". All
  three fail with the old code (the error escapes the tile with the phase
  on; the parameters are cleared and the next rendering waits in the queue;
  the phase stays on).
- Parity exceptions: none. No recorded scenario paints an element that
  throws.

## BUG-010 setText leaves the text core's change events locked while a font is missing

Old code: chunk.vendor.js module 70, GText.setText (16684-16690).

- Reproduce: open a file whose text uses a font that isn't available yet
  (a Google font still loading, a local font that is gone). Restoring the
  text calls setText(content, true, true) with locked change events.
- Old: setText locked the text core's change events, found a run whose font
  wasn't resolved, marked the text to be set later and returned without
  unlocking. The core stayed locked until some later locked setText got
  through, so inline edits in that time sent no change events and never
  reached the text's content, and a save could write the stale text.
- New: setText unlocks the change events before it returns to wait for the
  font. The deferred setText once the font arrives is unchanged.
- Test: src/engine/text/text.test.ts, "unlocks the change events when
  setText waits for a missing font (BUG-010)" (the core's lock is 1 after
  the call with the old code, 0 now; old-text.json still records the old
  1).
- Parity exceptions: none. No recorded scenario restores a text with a
  missing font and then reads the lock or edits the text.

## BUG-011 A mask in a plain group erases everything painted before it

Old code: chunk.vendor.js module 911, GElement.Stylable _paintStyle (the
separate-canvas choice at 117590); module 122, GGroup._paintStyleContent
(28134).

- Reproduce: group a shape with another shape on top, give the top shape
  the blend mode Mask or Inverse mask in the inspector (appearance blend
  select), and leave the group at 100% opacity with normal blend and no
  effect. Or open parity/corpus/files/masks.gvdesign.
- Old: a group paints into its own canvas only when its opacity or blend
  mode needs one. A plain group painted its children straight onto the
  canvas below, so the masking child's destination-in (Mask) or
  destination-out (Inverse mask) composite hit that whole canvas: the page
  background and every element painted before the group were erased
  outside the mask (Mask) or inside it (Inverse mask), and in the view the
  page showed the transparency checkerboard. Only groups with an effect,
  an opacity below 100% or a blend mode masked just their own children. A
  masking child directly in a layer erased the page the same way.
- New: a group, layer or symbol with a direct child whose blend is Mask or
  Inverse mask paints through its own canvas (the same path a group with
  opacity takes), so the mask cuts only the siblings painted before it in
  that container. Saved files are unchanged.
- Test: src/engine/scene/group.test.ts, "with a masking child (BUG-011)":
  a plain group and a layer with an "m" or "!m" child paint through their
  own canvas, and a mask in a nested group isolates only that group. All
  four fail with the old code.
- Parity exceptions: parity/exceptions/BUG-011.json. Checked against the
  old app: with every masking group of masks.gvdesign set to an opacity of
  0.999999 (which isolates it there without changing a pixel), the old
  app's PNG and JPEG exports equal the new app's byte for byte, so
  io-export-bitmap/corpus/masks and the corpus preview, bitmap and view
  renders differ only by the isolation. The PDF export ignores mask blends
  in both apps (it draws the mask shapes as plain black shapes); its
  `.fixed` output differs from the old one only in a q/Q pair around each
  masking group and the gradient pattern matrices of the shapes inside
  them, which move by (-2, +18) in PDF space. That puts the gradients
  exactly on their rectangles (checked against the gradient stops); the
  old export drew them 2 px to the right. platform/gvthumb/corpus/masks
  (`.fixed` recorded on CI) shows the masked groups where the old
  thumbnail was black. Pending: import-export/corpus/masks.

## BUG-012 Offset drops inset parts of an open path that come near the source

Old code: chunk.vendor.js module 651, GVertexOffsetter.generatePolyOffset
(87884-87903, the loop `B < w.count` at 87896).

- Reproduce: offset an open path to one side only on the inset side, where
  the inset crosses itself (a tight curve next to a long line): Modify >
  Offset with a negative value, Vectorize Border of an inside border, or
  inside text on a path. For example the path `M 42 94 L 25 13 C ...`
  of the pinned unit test, offset by 30 or 60.
- Old: the trimmed inset is split where it crosses itself, and each part
  that comes near the source again is meant to be clipped around the
  source's ends, as the outset side does with _excludeCircleInside. The
  inset loop ran up to `sourceHits.count`, which an array doesn't have, so
  it never ran and every such part was dropped: the inset lost pieces the
  outset of the same path keeps, and in the pinned case the result was
  empty.
- New: the inset loop runs over the source hits and clips a part near the
  path's ends with _excludeCircleInside, like the outset loop. Closed paths
  and two-sided offsets are not affected. The clipped parts have the same
  quality as the outset's: with an offset much larger than the path's
  curvature both sides can still cross the source. An inset of 0 on an
  open path now reaches the same "Cannot read properties of null (reading
  'point')" as an outset of 0 (QUESTIONS.md "Offsetter: offset 0 on an
  open path with both sides throws"); no caller offsets by 0. The clipping
  reached the old slip of QUESTIONS.md "Offsetter: the rest of a cut arc
  starts at an unset cut point" on the inset side, where it put NaN into
  the output, so the rest of a cut arc with no earlier line cut now starts
  at the second circle hit.
- Test: src/engine/geometry/vertex-offsetter.test.ts, "clips inset-only
  parts of an open path that touch the source near its ends (BUG-012)"
  (empty with the old code), and in vertex-offsetter.old-outputs.test.ts
  "keeps the inset parts of open paths that the old code dropped
  (BUG-012)". 33 of the 1,214 recorded old outputs change; their new
  outputs are in test-data/old-offsetter-outputs.fixed.json. Checked
  numerically: 32 are one-sided insets of open paths (one with a closed
  and an open sub-path), the 33rd (random snap 167) is a two-sided offset
  that only changes through the cut-arc start. Each new output has more
  vertices than the old one, none contains NaN, and every point of the old
  output lies on the new output (largest distance 0.000 after flattening
  both curves), so the fix only adds the parts the old code dropped. The
  one case that now throws is the offset-0 case above (random rr 36).
- Parity exceptions: none. No parity scenario offsets an open path on the
  inset side only (engine-geometry/pathops covers closed paths and
  two-sided offsets; all of them still match).

## BUG-013 Offset tangent point uses dx for y

Old code: chunk.vendor.js module 651, GVertexOffsetter._getSegmToArcSqrDist
(89212-89213, `g = c[0] * p + o.getY()` with p = dx).

- Reproduce: offset a path where a straight segment of the offset outline
  is exactly tangent to the circle of an arc of the source (rare; it
  decides which parts _gcppFilter keeps). Directly: the squared distance
  between the line (-20, 10)-(20, 10) and the quarter arc from (10, 0) to
  (0, 10) around (0, 0).
- Old: when the line touched the circle, the touch point was computed as
  (p1.x + t * dx, p1.y + t * dx) instead of p1.y + t * dy, so for any line
  that isn't at 45 degrees it landed off the line, the "touch point inside
  the segment" test failed and the distance fell back to the end points
  (200 instead of 0 in the example). An offset part that touches the
  source could then be kept although it should be dropped.
- New: the touch point uses dy for y.
- Test: src/engine/geometry/vertex-offsetter.test.ts, "puts the tangent
  point of the segment-to-arc distance on the line (BUG-013)" (200 with
  the old code). In vertex-offsetter.old-outputs.test.ts six of the
  recorded helper cases change, all to 0, listed in
  test-data/old-offsetter-outputs.fixed.json. Checked for each: the line
  touches the circle at a point of the arc that start, center and bulge
  define, or passes through the arc's given end point, so 0 is the right
  distance. None of the 1,214 recorded offset outputs changes.
- Parity exceptions: none. engine-geometry/pathops/offsetter still matches
  the old app.

## BUG-014 Boolean intersections: one collinear pair drops every later hit, quadratic-vs-curve hits unlimited

Old code: chunk.vendor.js module 187, _treeIntersect (38653-38662,
`f.splice(P)`, and 38669, `T.cp2 ? (I.cp2 ? w < 9 : w < 6) : I.cp2 ? 6 : 4`).

- Reproduce: path operations (Union, Subtract, Intersect, Difference) and
  compound shapes on the intersector path that keeps Béziers (compound
  shapes with many children, or after the 10 s timeout), with two paths
  that share a straight edge piece next to curves, or with a quadratic
  curve (from an import) against another curve.
- Old: when a segment pair turned out to be collinear, the hits already
  found for that pair were removed with `splice(index)`, which also removed
  every hit found after it, of any other pair, so the boolean worked with
  intersections missing. And the number of hits kept per curve pair was
  limited (cubic-cubic 9, cubic-quadratic 6, curve-line 3 or 2) except
  when the first curve was a quadratic and the other one a curve: there
  the expression gave the constants 6 or 4, which are always true, so every
  hit of the flattened curves was added. The result depended on the
  argument order: a quadratic against a nearly equal cubic gave 8 hits,
  the same cubic against the quadratic 6.
- New: only the collinear pair's own hits are removed
  (`splice(index, 1)`), and a quadratic against a cubic or a quadratic is
  limited to 6 or 4 hits, like the other way round.
- Test: src/engine/geometry/boolean/fixture-cases.test.ts, the targeted
  case "block.quadCubicNear" and "matches the seeded differential fuzz,
  seed 11", which now compare with old-fixtures.fixed.json (both fail with
  the old code), and "has fixed outputs only for recorded cases they change
  (BUG-014)". Three of the 2,045 recorded outputs change, checked against
  full (unhashed) outputs of the old and the new code:
  - block.quadCubicNear: the first 6 of the old 8 hits, the same 6 hits
    the old code already gave with the arguments swapped.
  - fuzz 11.23.bool0 and 11.23.bool5 (the same shapes, two settings): the
    same 7 intersections; the result of clipOp(2) keeps one more
    vertex, (78.429, 54.411), which lies on the straight edge from
    (86.635, 70) to (69.108, 36.701). The shape is the same.
  The collinear.* cases don't change.
- Parity exceptions: none. The engine-geometry/boolean and pathops
  scenarios still match the old app.

## BUG-015 Fonts whose weight is only in the typographic subfamily get weight 400

Old code: chunk.vendor.js module 726, GOpenTypeUtil.getOpenTypeInfo
(100134-100180).

- Reproduce: import OpenSans-Light.ttf, OpenSans-SemiBoldItalic.ttf or
  OpenSans-ExtraBold.ttf (Fonts > Import, or a local font in the desktop
  app), or any font family that keeps its extra weights in the
  typographic subfamily name.
- Old: weight and style were read from the subfamily name (name id 2)
  alone. Fonts with more than the four classic styles name only "Regular",
  "Italic", "Bold" or "Bold Italic" there and put the real weight into the
  typographic subfamily (id 17), so Open Sans Light, SemiBold and
  ExtraBold (and their italics) all came out as weight 400. They showed up
  as Regular or Italic duplicates, and a text asking for weight 600 never
  found the SemiBold file. Noto Sans CJK KR Bold got 400 too.
- New: the weight and the style come from the typographic subfamily when
  it names them, and from the subfamily otherwise, with the same keyword
  rules as before. Open Sans Light is 300, SemiBold 600, ExtraBold 800
  (italics keep their style), Noto Sans CJK KR Bold 700. Fonts without a
  typographic subfamily are read as before; the family name is unchanged.
- Test: src/engine/text/fonts/open-type-font.test.ts, "reports weight 600
  for OpenSans SemiBoldItalic from its typographic subfamily (BUG-015)"
  and "reads names and styles like the old reader, weights also from the
  typographic subfamily (BUG-015)", which compares the old recording
  (__fixtures__/old-fonts.json) with these seven weights changed and
  nothing else; the collection tests do the same for the collection's
  first font, OpenSans-Light. All fail with the old reader. font-probe.ts
  now asks for the light font of the test collection by the weight the
  reader reports (400 in the old app, 300 now), so its table offsets are
  still compared.
- Parity exceptions: parity/exceptions/BUG-015.json.
  engine-model/extras/opentype-helpers (Light 300, SemiBoldItalic 600,
  ExtraBold 800) and engine-model/fonts/browser-probe (the collection's
  first font 300); each `.fixed` file differs from the old output only in
  those weights (checked with a field by field diff). Pending, not
  enabled for the new app yet: electron/settings-persist,
  electron/migration-old-userdata and platform/storage/old-session-profile
  import an ExtraBold font (OpenSans-ExtraBold renamed to "Mig Fonts") and
  record it as weight 400; once enabled they should get 800.

## BUG-016 Restored ready shapes skip their base constructors

Old code: chunk.vendor.js module 530, GSimpleShape constructor
(75048-75078, the base constructor only inside `if (e)`) and restore
(75195-75210).

- Reproduce: draw a ready shape (Toolbar > ready shapes), save and reopen
  the file, or duplicate, copy and paste it, or undo its deletion. Every
  one of these creates the shape without a processor and restores it from
  its blob.
- Old: without a processor the constructor did nothing, not even the base
  constructors. The restore set the saved properties, but `_paintSharp`
  and the reference list `$refs` were never created. A loaded ready shape
  was painted without pixel snapping in the view (soft edges where a
  newly drawn one is crisp), and linking it to a shared style called
  `$refs.concat` on undefined.
- New: the constructor runs the base constructors and sets pixel snapping
  in both cases; with a processor it goes on as before. Saved files are
  unchanged.
- Test: src/engine/scene/simple-shape.test.ts, "restores a ready shape
  with pixel snapping and a reference list (BUG-016)": after a save and a
  load the shape snaps to pixels, has an empty reference list and records
  a shared style link. It fails with the old constructor (`_paintSharp`
  false, `$refs` undefined).
- Parity exceptions: parity/exceptions/BUG-016.json,
  corpus/shapes-ready/render-light and render-dark: the loaded ready shapes
  are drawn pixel-snapped. Checked that all 9,725 differing pixels lie
  within 2 px of a shape edge in the old render; fills are unchanged.
  engine-model/nodes/defaults-constructed: a ready shape constructed
  without a processor now reports the base defaults instead of undefined
  for its 28 properties; each equals the value of a constructed rectangle
  (`sref` stays undefined), and the rest of the output is unchanged.
  engine-model/special/ready-shape, the preview, the bitmap and the
  exports of shapes-ready.gvdesign don't snap and still match.

## BUG-017 An image dropped into an image grid gets a NaN itrf

Old code: chunk.vendor.js module 534, GImageGrid addImage (75697-75722)
and _prepareVertices (75588-75630).

- Reproduce: open a file that holds an image grid and drop an image onto
  one of its cells with the select tool (or call addImage), then let the
  image load.
- Old: addImage stored the offset as an [x, y] pair at the cell's index
  (`off[i] = [o, o]`), but _prepareVertices reads two plain numbers per
  cell (`off[2i]`, `off[2i + 1]`). For the first cell it added the pair to
  a number, so the image's itrf got a NaN translation, the image wasn't
  painted and the file saved `null` for it; for later cells it read the
  wrong slots or none.
- New: addImage stores two numbers per cell and fills the slots of earlier
  cells with 0. Files from the old app that hold [x, y] pairs are still
  read pair by pair, and the next addImage turns them into the flat form.
  The offset keeps the old value (the x distance to the cell center for
  both coordinates).
- Test: src/engine/scene/image-grid.test.ts, "fits a dropped image with a
  finite itrf, two offset numbers per cell (BUG-017)" (fails with the old
  addImage) and "puts an image into the nearest cell, saving the x offset
  for both coordinates", now with the flat offsets.
- Parity exceptions: parity/exceptions/BUG-017.json.
  engine-model/special/image-grid stores `off` as `[o, o]` instead of
  `[[o, o]]` (same value). engine-model/image/grid-images has the itrf
  translation 1.5714285714285705 instead of NaN; checked in the old app:
  the same grid with its offsets rewritten flat before the image loads
  gives exactly this itrf. engine-model/image/paint-grid now paints that
  image (29 pixels in the cell's corner). Nothing else in the three
  outputs changes.

## BUG-018 The broken-image cross ignores the crop origin

Old code: chunk.vendor.js module 95, GImage._paintImageCanvas
(24921-24936).

- Reproduce: crop an image (so its crop box doesn't start at 0, 0), then
  make its source fail to load, for example by opening a file whose image
  url no longer resolves.
- Old: the grey placeholder box was drawn at (px, py, pw, ph), but the red
  cross went from (px, py) to (pw, ph) and from (pw, py) to (px, ph): the
  sizes were used as end coordinates, so for a crop box away from 0 the
  cross ended inside the box and didn't reach its other corners.
- New: the lines go from (px, py) to (px + pw, py + ph) and from
  (px + pw, py) to (px, py + ph). With a crop box at 0, 0 nothing changes.
- Test: src/engine/scene/image.test.ts, "draws the error cross corner to
  corner of a crop box that doesn't start at 0 (BUG-018)" (fails with the
  old end points).
- Parity exceptions: parity/exceptions/BUG-018.json,
  engine-model/image/paint-error (px 4, py 2, pw 30, ph 20): the cross now
  reaches all four corners of the 30 x 20 bitmap, the old one only the top
  left. Every differing pixel lies on the old or the new lines (checked
  pixel by pixel); the grey box is unchanged.

## BUG-019 Contact shadow grows its kept box on every padding call

Old code: chunk.vendor.js module 1028, GContactShadowEffect
getEffectPadding (234828-234852, `_savedBBox = _savedBBox.expanded(...)`).

- Reproduce: give an element a contact shadow together with another
  effect that has a padding (a drop shadow, a blur) and let the view paint
  it several times, for example by moving another element nearby.
- Old: getEffectPadding kept the element box and grew it by the other
  effects' padding in place. Every later call without a new box (the
  overlay paint calls it on every paint) grew the kept box again, so the
  padding and the box the shadow is drawn from got larger with each paint
  until the paint box was computed again.
- New: the element box is kept as it is, and the grown box is computed
  from it on each call. Repeated calls give the same padding and the same
  box.
- Test: src/engine/style/effects/effects-catalogue.test.ts, "the contact
  shadow keeps the box grown by the other effects, once (BUG-019)": a
  second and a third call return the first call's padding (with the old
  code the second call's bottom padding grows from a 74 to an 88 high
  box).
- Parity exceptions: none. The recorded renders and exports with contact
  shadows (engine-model/render effect cases, corpus effects-extra-shadows)
  compute the padding with a new box each time and still match.

## BUG-020 A fake text gives only its first backup outline to vertex readers

Old code: chunk.vendor.js module 70, GText readVertex (16880-16887) and
hasVertexForRead (around 16915-16921).

- Reproduce: open a file with a text of several style runs whose font is
  missing (or a text imported from a PDF), so the text is a fake text
  drawn from its backup outlines (`_bkpPath`, one per run). Look at it in
  outline view, hover it, or read its vertices (outline export, Vectorize
  Text).
- Old: readVertex and hasVertexForRead read the backup path at
  `_vertexIterator`, which rewindVertices set to 0 and nothing ever moved
  on. Only the first run's outline came out, while painting drew all
  runs, so the outline view, hover and selection showed only the first
  run.
- New: when one backup outline is read to its end, reading goes on with
  the next one; hasVertexForRead looks at the current and the remaining
  ones.
- Test: src/engine/text/text.test.ts, "reads every backup outline of a
  fake text (BUG-020)": the outline of the two-run fake text starts with
  the first run's vertices and its bounds are the union of both runs'
  bounds (the old outline had the first run's bounds alone). The probe's
  fakeVertices and the three fake-text undo cases (fakeMoved,
  fakeMoveUndone, fakeMoveRedone) now compare with
  __fixtures__/old-text.fixed.json; they differ from old-text.json only in
  the outline's vertex digest and its width (32.16 to 78.84, and 64.32 to
  157.68 at twice the size), which is the width of the text's source box.
  All four fail with the old reader.
- Parity exceptions: none. No parity scenario reads the vertices of a fake
  text with more than one run (engine-model/text still matches).

## BUG-021 replaceFonts writes the style twice and never the weight

Old code: chunk.vendor.js module 70, GText.replaceFonts (17982-17986).

- Reproduce: open a file whose text uses a missing font and replace it
  with a font of another weight, through the missing fonts dialog
  (Replace), the text inspector's font replacement or an imported font
  that takes over a missing one. Save the file.
- Old: with a font as the replacement and the content updated, replaceFonts
  assigned `$_tfs = font.getWeight()` and then `$_tfs = font.getStyle()`.
  The second write won and `_tfw` was never set, so the text's own weight
  in `content` and in the file stayed stale (or missing) while the runs
  had the new weight.
- New: the weight goes to `_tfw` and the style to `_tfs`.
- Test: src/engine/text/text.test.ts, "replaces fonts (fontSetterContent)"
  and "replaces fonts (fontContent)": the stored blob now has `_tfw: 700`
  for the bold replacement, where old-text.json has no `_tfw`; everything
  else equals the old recording. Both fail with the old code.
- Parity exceptions: none. No recorded scenario replaces a font
  (ui/dialog/missing-fonts only shows the dialog).

## BUG-022 Text border pattern box reads the text's own `_ba`

Old code: chunk.vendor.js module 70, GText._paintBorder (18615-18618).

- Reproduce: give a text an Inside border with a gradient or texture
  pattern and compare the pattern with the same border on a rectangle.
- Old: before building the border's pattern, the box the pattern spans is
  widened by the border's reach unless the border is inside. The check
  read `$_ba` of the text, which a text never has (it is a border layer
  property), so every text border pattern box was widened, also for
  Inside borders, where shapes keep the box as it is. The gradient or
  texture of an inside text border was stretched over a box larger than
  the text.
- New: the check reads the border layer's alignment, as shapes do
  (shape.ts). Center borders still widen by half the width, outside
  borders by the full width.
- Test: src/engine/text/text.test.ts, "widens the border's pattern box
  only for borders that aren't inside (BUG-022)": for a 100 x 50 pattern
  box and a 10 wide border, Inside keeps 100 x 50, Center gives 110 x 60
  and Outside 120 x 70. The old code widens the Inside box too.
- Parity exceptions: none. No recorded scenario has a text with an inside
  pattern border; the corpus, export and engine-model text scenarios still
  match.

## BUG-023 deCRLFify replaces only the first line break

Old code: chunk.vendor.js module 161, GTLUtil.deCRLFify (35257-35263).

- Reproduce: set or paste a text with several Windows (CR LF) or classic
  Mac (CR) line breaks into the text core, for example words from a PDF
  import or a string with lone CR characters.
- Old: deCRLFify called `replace("\r\n", "\n")` and `replace("\r", "\n")`
  with strings, which replace only the first match each. Every later
  CR LF kept its CR and every later lone CR stayed, so stray CR characters
  were laid out and saved (`a\r\nb\r\nc\rd` became `a\nb\n\nc\rd`: the
  second CR LF turned into two breaks and the lone CR stayed). GText
  already turns CR LF into LF before it reaches the core, so mainly lone
  CR characters were affected.
- New: both replacements are global, so every CR LF and every lone CR
  becomes one LF. Tabs still become three spaces.
- Test: src/engine/text/gtl/tl-core.test.ts, "normalizes every line break
  (BUG-023)": `deCRLFify("a\r\nb\r\nc\rd\te\r")` gives `"a\nb\nc\nd   e\n"`
  (the old recording, still checked, is `"a\nb\n\nc\rd   e\r"`).
- Parity exceptions: none. No recorded scenario sets a text with more than
  one line break of these kinds through the text core.

## BUG-024 HarfBuzz clusters used as UTF-16 indexes

Old code: chunk.vendor.js module 587, GOpenTypeFont.stringToGlyphs
(82205-82250).

- Reproduce: put a non-ASCII text (accented letters, Arabic, Hebrew,
  Devanagari, CJK) on a path and export it as SVG or PDF, or use a text
  pattern on such a text. These read the `text` of each shaped glyph.
- Old: HarfBuzz reports each glyph's cluster as a UTF-8 byte offset into
  the text, and the old code used it as a string index: `text.slice(
  cluster, nextCluster)`. With characters of more than one byte the slices
  drifted: "éà" (decomposed) gave "éa" and "̀", "日本語のテキスト" gave
  "日本語", "のテキ", "スト" and then empty strings, and right-to-left text
  got mostly empty strings, so text-on-path exports showed shifted or
  missing characters. Carets and selection don't use it.
- New: the byte offsets are mapped to string indexes. The first glyph of a
  cluster gets the cluster's characters (up to the next cluster), the
  other glyphs of the same cluster get "". Positions, advances and glyph
  ids are unchanged.
- Test: src/engine/text/fonts/open-type-font.test.ts, "HarfBuzz glyph
  texts (BUG-024)": clusterTexts maps UTF-8 offsets (two- and four-byte
  characters, a cluster of two glyphs, right-to-left order), the shaped
  "éà" and Hebrew texts give one character per glyph, and every entry of
  __fixtures__/old-fonts.fixed.json differs from old-fonts.json only in
  the glyph texts (187 shaping entries). The stringToGlyphs tests compare
  with those entries; they fail with the old code. harfbuzz.test.ts still
  checks that HarfBuzz itself reports byte offsets.
- Parity exceptions: parity/exceptions/BUG-024.json,
  engine-model/fonts/browser-probe: only the text field of the HarfBuzz
  glyphs differs (519 values, checked field by field). The io-export-svg,
  io-export-pdf and engine-model/text scenarios still match.

## BUG-025 Text core undo splices at the start and rolls back in a cascade

Old code: chunk.vendor.js module 652, makeEditCommand (89677-89688) and
the rollback in the layout (around 89759).

- Reproduce: in the text core, edit a text (setText on a range, toggle a
  list) and undo it, or let a layout fail after an edit so the document
  rolls back through its undo log ("A bug somewhere has produced an
  invalid state - rolling back").
- Old: an edit command logged its inverse as
  `makeEditCommand(document, start, words.length, removed)`, the
  signature of carota's free function, so the inverse got the document as
  its start and spliced the removed words in at index 0 with a wrong
  count. Undo broke the word list (stray words, `"word:undef"`), the
  layout failed, and each failure rolled back once more until the undo
  log was empty; afterwards the text had no frame and plainText and saving
  threw. The editor doesn't call undo, so in the app this only follows
  another layout failure.
- New: the inverse is `makeEditCommand(start, words.length, removed)`: it
  puts the removed words back where they were. Undo restores the text
  before the edit, redo the edited text, and no rollback happens.
- Test: src/engine/text/gtl/document.test.ts, "undoes and redoes <case>
  (BUG-025)" for setText, setTextAtStart, twoEdits, toggleList and
  toggleListOff, compared with __fixtures__/old-gtl-document.fixed.json:
  every step keeps a frame and needs no rollback, where the old recording
  breaks; and "undoes a setText back to the text before it (BUG-025)".
  All fail with the old code. The "fails to load, splice or lay out" cases
  don't change.
- Parity exceptions: none. No recorded scenario undoes inside the text
  core.

## BUG-026 Undo, Save, Redo of an inserted image makes the next save fail

Old code: chunk.vendor.js module 227, GDictionary serialize (44947-44956,
sanitize then flush); module 658, GSceneDictionary (92130-92374, the throw
at 92322).

- Reproduce: Modify > Flatten (F7) a shape, Paste Image or drop a PNG
  file, then Undo, save the file, and Redo. Save again. The same happens
  for Delete, Save, Undo of an image.
- Old: every save flushes the scene dictionary and deletes entries that
  nothing refers to. After the Undo the image is out of the scene, so its
  entry (the image data) was deleted, while the undo history still held
  the image with its `dictionary://` url. Redo inserted it again, the
  dictionary found no entry for the url, and every later save threw
  "Missing entry value for dictionary://..."; the document couldn't be
  saved any more and the image data was gone.
- New: the save still writes only the entries something refers to, so
  files are unchanged, but the scene dictionary keeps the entries it drops
  aside. When a node with such a url is inserted again (or a save finds a
  node pointing at one), the entry comes back with its data. Loading a
  document clears the kept entries. The kept entry gives up its decoded
  canvas, which is decoded again when needed.
- Test: src/engine/style/scene-dictionary.test.ts, "keeps the data of an
  image removed before a save for when it comes back (BUG-026)": insert,
  remove, save (no entries written), insert again, save: the entry is
  written with its data and one reference. Fails with the old dictionary
  (the value is gone). "recreates a missing entry from the stored url and
  says so" still throws for an entry deleted outside a flush.
- Parity exceptions: parity/exceptions/BUG-026.json.
  editor-actions/exec/modify.path2bmp and modify.path2bmp--two: the
  document after Redo is "same as after" (it serializes like the
  document right after Flatten) instead of the serialize error; nothing
  else in the output changes. The same holds for
  editor-actions/shortcuts/modify (the flatten case) and
  editor-actions/dnd/drops (png-file, two-files): their .fixed files
  differ from the old ones only in those afterRedo.doc values (checked
  with a structural diff). Pending, not enabled for the new app yet:
  editor-actions/clipboard/paste-events (paste.paste).

## BUG-027 Symbol instances miss text changes of their master

Old code: chunk.vendor.js module 216, the GSymbol property push
(content merge at 43423 and 43455, the oldValue test of the selection
path, the run property copy of _assignChangedTextContentProperties);
module 70, GText.setText (16656-16720), which doesn't write `content`.

- Reproduce: create a text and make a symbol of it without typing into
  the text first (or set its text through setText, as the text tool
  does), place an instance, then change the master text's font size in
  the inspector. Or color part of a master text in the inspector while
  editing it, after an undo or a whole-text color change gave the
  instance its color in another form.
- Old: an instance's text follows a master text change by diffing the
  master's runs against the master's previous `content`. setText never
  writes `content`, so a text that only got its runs from setText has no
  content, and the merge compared with nothing and changed nothing. The
  instance looked in sync but kept the old size. When a selection was
  formatted, the instance's value was compared with the master's old
  one by ===, and a color stored once as "C#[...]" and once as an
  object never matched, so the instance kept its color.
- New: a master text without content counts as its start text (the runs
  of its first setText), as Text.setProperties already reads it, so the
  in-sync instance gets the new size. When no selection is formatted,
  a run property is only copied to an instance that still has the
  master's old value, so an instance with its own size keeps it, as
  with the selection path and the other properties. The text color is
  copied as before on that path, since the two contents can hold the
  same color in forms that don't compare ("transparent" and black); on
  the selection path it compares by value. A text change made with setText
  alone still reaches no instance, since setText sends no property
  change. In the app only a text's first setText (text tool, paste as
  text) leaves the content empty. Typing and the inspector write it.
- Test: src/engine/scene/symbol-scenarios.test.ts, "an in-sync instance
  follows a size change of a new master text, an overridden one keeps
  its size (BUG-027)" (the in-sync instance keeps 20 with the old code),
  "an in-sync instance follows a color set on a selection when the two
  contents store the color differently (BUG-027)" (the instance stays
  red with the old code), and the text-merge scenario there, which now
  compares with text-merge.fixed.json.
- Parity exceptions: engine-model/symbols-branches/text-merge. The
  `.fixed` file differs from the old recording only in the in-sync
  instance's runs (`i1`) from the `size` step on.

## BUG-040 Toggle marquee over a highlighted selected node throws

Old code: chunk.vendor.js module 82 (GEditor
highlightSelectablesUnderCollision), line 20723.

- Reproduce: select an element, Shift-drag a marquee over it, release
  Shift during the drag and press it again.
- Old: when a toggle marquee reaches a selected element that is still
  highlighted, the old code removed the highlight and then ran
  `removeFlag++` on an undeclared global, which throws a ReferenceError.
  Every following pointer move threw again, the elements after it in the
  scene were never visited, and the highlight stopped updating.
- New: the highlight is removed and the element stays selected, as the
  surrounding code means; the rest of the scene is updated as usual.
- Test: src/editor/editor.test.ts, "BUG-040: a toggle marquee over a
  highlighted selected node unhighlights it and goes on" (fails with the
  old code: ReferenceError: removeFlag is not defined).
- Parity exceptions: none. No recorded scenario toggles a marquee over a
  highlighted selected element (the pointer/marquee-* scenarios release
  the marquee without changing Shift mid-drag).

## BUG-041 Magic tool throws on a selection with open sub-paths

Old code: chunk.vendor.js module 764 (GMagicTool._doTheClip), lines
106867-106930 (the throw at 106924).

- Reproduce: select a closed shape together with an open path (or a
  compound path with an open part) and draw a magic stroke across the
  shape.
- Old: after uniting or subtracting the stroke, the old code removed the
  touched elements and then called `.item.getParent()` on the open
  sub-paths. Those are raw vertex sources without an `item`, so the mouse
  handler threw a TypeError. The closed shapes were already removed and the
  result never inserted, but the transaction was still committed as
  "Create freehand path": the document kept the raw stroke and lost the
  shape until Undo (Q-193).
- New: the tool remembers which element each open part comes from and
  removes those elements, as the loop meant. The open parts are already
  part of the result (the old code concatenated them before the throw), so
  the result holds the clipped shape and the open parts, and it is
  selected.
- Test: src/editor/tools/view-tools.test.ts, "BUG-041: unites a compound
  path that has an open sub-path and keeps the open part" and "BUG-041:
  removes a selected open path whose part went into the result" (both fail
  with the old code: TypeError: Cannot read properties of undefined
  (reading 'getParent')).
- Parity exceptions: none. The magic/* scenarios select only closed
  shapes.

## BUG-042 Finishing a freehand stroke with Shift up throws in the multi-page view

Old code: chunk.vendor.js module 335 (GFreehandTool._modifiersChanged),
lines 61192-61201, and GEditor.updateByMousePosition (module 82).

- Reproduce: in the multi-page view (F6), draw with the freehand tool,
  press Shift during the stroke for straight segments, release the mouse,
  click a further point with Shift held and then let Shift go.
- Old: letting Shift go finishes the stroke by calling _mouseRelease with
  the ModifiersChangedEvent instead of a mouse event. Its `client` is
  undefined, and in the multi-page view updateByMousePosition calls
  Rect.containsPoint(undefined), which throws a TypeError (checked in the
  old app: "Cannot read properties of undefined (reading 'getX')" from
  containsPoint). The stroke stays open and unselected and the tool
  doesn't reset. In the single-page view the position isn't read, so it
  finishes normally (Q-162).
- New: the stroke is finished with the last mouse event, so the page
  under the pointer is updated from where the pointer is. The single-page
  view behaves as before.
- Test: src/editor/tools/freehand-tool.test.ts, "BUG-042: Shift up
  finishes the stroke in the multi-page view too" (fails with the old
  code: TypeError: Cannot read properties of undefined (reading 'getX')).
- Parity exceptions: none. freehand/shift-straight-segments runs in the
  single-page view, where nothing changes.

## BUG-043 Scaling a slice with the transform box sets its height to 0

Old code: chunk.vendor.js module 1084 (GSliceEditor._applyTransform),
lines 237400-237424 (`* o[1]` at 237413).

- Reproduce: select a slice (alone or with other elements) and scale it
  with the transform box (Q), or apply any scale to it that goes through
  the editor's transform without an element preview.
- Old: without a preview the new height was the old height times the
  transform's vertical shear (matrix[1]) instead of its vertical scale,
  so a plain scale set the height to 0. x and y became x plus the
  translation, ignoring the scale around the pivot (Q-190).
- New: without a preview the slice's box is mapped through the
  transform, and x, y, w and h come from the mapped box. A rotated
  transform is still dropped, and the preview path (resize handles) is
  unchanged.
- Test: src/editor/element-editors/slice-editor.test.ts, "BUG-043: maps
  the slice's box through a scale without a preview" (fails with the old
  code: [110, 70, 160, 0] instead of [210, 170, 160, 120]).
- Parity exceptions: none. No recorded scenario scales a slice through the
  transform box.

## BUG-044 Shift on a corner shoulder drag starts the right shoulder from the left one

Old code: chunk.vendor.js module 127 (GPathEditor._movePreviewPointShoulders),
lines 29993-30045 (the bug at 30019).

- Reproduce: in detail mode, give a corner point different shoulder
  lengths (cl 10, cr 20, not uniform) and drag its left shoulder with
  Shift held.
- Old: with `cr` set, the right shoulder's start value was read from `cl`,
  so both shoulders started from the left one. Dragging the left shoulder
  from 10 to 15 left cr at 5 instead of 15, and the returned translation
  was off by the same amount (Q-189).
- New: the right shoulder starts from `cr`. The Shift branch outside
  detail mode still reads the unset values and gives a NaN translation;
  that only reaches a hint that ignores path parts and stays as it was.
- Test: src/editor/element-editors/path-editor.test.ts, "BUG-044: starts
  the right shoulder from cr when Shift drags a shoulder in detail mode"
  (fails with the old code: translation 10 instead of 20, cr 5 instead of
  15).
- Parity exceptions: none. No recorded scenario Shift-drags a shoulder of
  a corner with different shoulder lengths.

## BUG-045 A transform box pivot at x = 0 or y = 0 counts as no pivot

Old code: chunk.vendor.js module 546 (GTransformBox constructor), lines
79587-79588.

- Reproduce: with the transform box (Q) active, move its pivot onto the
  page's left or top edge (x = 0 or y = 0, where it snaps), then
  transform the selection.
- Old: the constructor took the pivot with `cx || centre`, so a pivot at
  0 was replaced by the box centre on that axis. The box is rebuilt after
  each transform keeping its pivot, so the pivot jumped back to the centre
  after the first transform (Q-137).
- New: only a missing pivot (null) falls back to the centre.
- Test: src/editor/element-editors/transform-box.test.ts, "BUG-045:
  rotates around the centre unless one is given, also at 0" (fails with
  the old code: [100, 50] instead of [0, 0]).
- Parity exceptions: none. No recorded scenario puts the pivot at 0.

## BUG-046 Pen: Space during a handle drag throws the anchor off by the scroll

Old code: chunk.vendor.js module 539 (GPenTool._updatePointProperties),
lines 76805-76820.

- Reproduce: with the pen tool, press to place a point, drag out its
  handles and hold Space while dragging to move the point itself. The app
  view is always scrolled (the page is centred), so this happens on every
  move.
- Old: the point's own coordinates plus the pointer delta were passed to
  _updatePoint, which reads its argument as a view position. In a
  scrolled view the point flew off by the scroll; zoom and path
  transforms broke it as well.
- New: the point is mapped to view space first (through the path editor's
  transform from native coordinates), the pointer delta is added there,
  and the returned view position is compared with that same view point.
- Test: src/editor/tools/pen-tool.test.ts, "BUG-046: moves the anchor by
  the pointer delta in a scrolled view too" (fails with the old code:
  [-130, -50] instead of [270, 150]).
- Parity exceptions: editor-tools/pen/space-moves-anchor. The `.fixed`
  file is the new app's output; compared with the old expected file
  (JSON diff of the normalized outputs) only the second anchor point's
  position and left handle differ: the anchor ends at (270, 150), the
  press point (250, 120) moved by the Space drag's (20, 30), and the left
  handle mirrors the right one at (220, 150), where the old app put the
  anchor at (-1730, -850) and the handle at (-3780, -1850). The right
  handle and everything else are the same.

## BUG-047 Snapping returns the unsnapped rect when equal spacing loses

Old code: chunk.vendor.js module 210 (GGuides.mapRect, the bbox guide
branch), lines 40798-40822.

- Reproduce: drag an element so that an equal-spacing match is in reach
  but another element's edge is nearer, for example in a row of boxes
  where the dragged box's edge is 1 px from a box below and the spacing
  match is 2 px away.
- Old: when the bbox guide found an equal-spacing candidate, its turn in
  the guide loop always returned: the spaced rect when the spacing won,
  otherwise the input rect unchanged, because the variable it returned
  started as the input rect. The edge snap the bbox guide had just found
  and all later guides (grid, guide lines, points, page, full pixels)
  were skipped (Q-121).
- New: the loop returns only when the spacing wins; otherwise the edge
  snaps and the later guides apply as for any other rect.
- Test: src/editor/guides/guides.test.ts, "BUG-047: snaps to an edge when
  an equal spacing is found but farther" (fails with the old code: x 92
  instead of 93).
- Parity exceptions: none. editor-tools/snap/equal-spacing and
  snap/equal-spacing-overlay have the spacing win and give the same output
  in the new app (re-run against the fixed build).

## BUG-048 Full pixels guide also rounds the bottom-right corner

Old code: chunk.vendor.js module 544 (GFullPixelsGuide constructor),
lines 79044-79050.

- Reproduce: in a px document with snapping to full pixels on, drag an
  element with a fractional width or height (20.5 px, say).
- Old: the constructor removed every snap zone except top-left with
  forEach over the zone list while disallowSnapZone spliced that list, so
  bottom-right was skipped and stayed. The guide then counted as a
  zonable guide, and mapRect rounded whichever of the top-left and
  bottom-right corners was nearer a full pixel, so the element's x or y
  could land off-pixel (Q-122).
- New: the constructor iterates a copy and keeps only top-left, so the
  top-left corner is always the one rounded.
- Test: src/editor/guides/guides.test.ts, "BUG-048: keeps only top-left on
  the full pixels guide" and "BUG-048: full pixels round the top-left
  corner of a rect, not the bottom-right" (both fail with the old code:
  zones ["tl", "br"], and x 10.5 instead of 10).
- Parity exceptions: none. editor-tools/snap/snap-zones and
  snap/snap-zones-overlay give the same output in the new app (re-run
  against the fixed build): their scenes don't snap to full pixels with a
  fractional size, and the zone marks they show come from the other
  guides.

## BUG-049 mapPoint returns another page's local coordinates (multi-page view)

Old code: chunk.vendor.js module 210 (GGuides.mapPoint), lines
40626-40687; module 742 (GPageGuide.map).

- Reproduce: in the multi-page view, drag a point (a path point, a pen
  point) near the edge of a page other than the active one.
- Old: GPageGuide answers in the coordinates of the page under the point
  and names that page. mapRect converts its pivots into that space, but
  mapPoint took the value as it was, so the point came back in the other
  page's local coordinates: active-page (498, 100) near page B's left edge
  became (0, 100) and the point jumped (Q-183).
- New: mapPoint converts a value another page answered with into the
  point's space (active-page space, or scene space for a page-relative
  point), the inverse of mapRect's pivot conversion. Values of the active
  page and of the guides that answer in active-page space are unchanged.
- Test: src/editor/guides/guides-multipage.test.ts, "BUG-049: mapPoint
  converts the other page's value into the point's space" (fails with the
  old code: (0, 100) instead of (500, 100)).
- Parity exceptions: none. No recorded scenario maps a point near another
  page's edge in the multi-page view.

## BUG-050 Snap scope stays on the other page after the pointer comes back

Old code: chunk.vendor.js module 153 (GBBoxGuide.map 32343,
checkDistanceGuidesMapping 32485) and module 741 (GPointsGuide.map
101546).

- Reproduce: in the multi-page view, edit inside a group (so snapping is
  scoped to the group's children) and drag across to another page and
  back.
- Old: over another page the bbox and points guides switch their snap
  elements to that page's top-level elements. Nothing switched them back
  when the pointer returned to the main page, so for the rest of the drag
  only the other page's elements were snap targets and the group's
  children stopped snapping (Q-184).
- New: over the main page the guides go back to the scope's own elements.
- Test: src/editor/guides/snap-scope.test.ts, "BUG-050: goes back to the
  scope when the point comes back to the main page" (bbox guide) and
  "BUG-050: goes back to the scope's items when the point comes back"
  (points guide); both fail with the old code (no snap after coming
  back).
- Parity exceptions: none. No recorded scenario drags a scoped selection
  across pages.

## BUG-051 The text tool caches an empty default measure for the session

Old code: chunk.vendor.js module 547 (GTextTool._getDefaultMeasure),
lines 80490-80512.

- Reproduce: drag out the first text box of the session before the
  default text font has loaded, then drag more text boxes after it has.
- Old: the tool measures "Your text here" once to decide whether a
  dragged box is low enough for an auto height. It called the meter with
  `new`, so when the font wasn't resolved yet (the meter returns null) it
  cached an empty object. Its height is undefined, so every dragged text
  box got a fixed height for the rest of the session (Q-151).
- New: an empty measurement is used for that drag only and not cached;
  the next drag measures again.
- Test: src/editor/tools/shape-tools.test.ts, "BUG-051: measures again
  next time when the font isn't resolved yet" (fails with the old code:
  the empty object is cached).
- Parity exceptions: none. The parity runs load the default font before
  any text box is dragged.

## BUG-052 A freehand click leaves an invisible closed one-point path

Old code: chunk.vendor.js module 335 (GFreehandTool._mouseRelease 61265,
_closeIfNeeded 61325-61328).

- Reproduce: with the freehand tool, click without moving.
- Old: the release gave the one-point stroke a second point 1 px to the
  right, then the closing check (end within 15 px of the start) moved
  that point back onto the first one and correctClosedAttribute merged
  the two. The result was a selected, closed path with one anchor point
  and its fill shown, which paints nothing and stays in the document
  (Q-163).
- New: a click isn't closed. It leaves the open two-point path the added
  point was meant to make, (x, y) to (x + 1, y), selected. The magic tool
  still treats a click as before.
- Test: src/editor/tools/freehand-tool.test.ts, "BUG-052: a click without
  moving leaves an open path with a second point 1 px right" (fails with
  the old code: one point, closed).
- Parity exceptions: none. No recorded freehand scenario is a plain
  click.

## BUG-053 A blocked arrange shortcut nudges the selection by 1 px

Old code: chunk.vendor.js module 334 (GSelectTool arrow key handling
around 59623, _applyKeyTransformation 59916).

- Reproduce: select an element that can't move further back (above an
  AlwaysBack element, or already at the back) and press Ctrl+Down (Cmd on
  macOS) with the pointer tool.
- Old: the select tool handles every arrow key as a nudge, also with
  Cmd/Ctrl, while the same key runs the arrange action. When the arrange
  changed the order, the reorder dropped the nudge preview. When it moved
  nothing, the preview stayed and was applied on key release as its own
  "Transform Selection" step: the element moved 1 px down (10 px with
  Shift).
- New: the select tool leaves Cmd/Ctrl with Up or Down to the arrange
  shortcuts (bring forward, send backward, and with Shift to front and to
  back) and doesn't nudge. Cmd/Ctrl with Left or Right still nudges, which
  moves a page without pushing others in the multi-page view.
- Test: src/editor/tools/select-tool.test.ts, "BUG-053: leaves Cmd/Ctrl
  with Up or Down to the arrange shortcut" (fails with the old code: the
  rect moves to y 150).
- Parity exceptions: editor-tools/editor/arrange-order-always-back is not
  enabled for the new app yet and goes to `pending`. Its probe
  blue-backward-blocked records the old 1 px move (blue at y 101, undo
  "Transform Selection"); the `.fixed` output should keep blue at y 100 with
  "Arrange Order" as the last undo step, and the following probe
  two-forward then has blue at y 100 too.

## BUG-054 Alt-drag duplicate shows the plain select cursor

Old code: chunk.vendor.js module 334 (GSelectTool.getCursor 58437-58443,
drag start 59090-59135).

- Reproduce: with the pointer tool, hold Alt and drag a selected element
  to duplicate it.
- Old: the duplicate cursor (select plus) needs the Moving mode. The drag
  start updated the cursor right away, but Moving is set in a 33 ms
  timeout after it, so the cursor stayed the plain select cursor for the
  whole drag.
- New: the cursor is updated again once the timeout sets Moving, so the
  drag shows the select plus cursor.
- Test: src/editor/tools/select-tool.test.ts, "BUG-054: shows the
  duplicate cursor once an Alt drag moves" (fails with the old code: the
  last cursor shown is the select cursor).
- Parity exceptions: editor-tools/pointer/alt-drag-duplicates. The
  `.fixed` file is the new app's output; compared with the old expected
  file (JSON diff) only the "dragging" probe's cursor differs:
  g-cursor-select-plus with select-plus.cur instead of g-cursor-select.

## BUG-055 The adaptive outline colour reads the bottom-right pixel

Old code: chunk.vendor.js module 39 (GBaseEditor.getOutlineColor), lines
7428-7436.

- Reproduce: select an element on a blue background, or next to a blue
  element, and compare the outline colour with the same element whose
  surroundings at the bottom-right corner of the view (or of the repainted
  area) differ.
- Old: the pixel position was clamped with a one-argument Math.min, so x
  and y were dropped and the background was always read from the canvas'
  bottom-right pixel. The outline colour (blue, white or dark blue)
  depended on whatever was painted there (Q-131).
- New: the background is read at the point the callers pass, just above
  and left of the element's paint box, clamped to the canvas. The element
  canvas has no origin or offset, so view pixels are canvas pixels; in a
  partial repaint a pixel outside the dirty area still holds the last
  paint.
- Test: src/editor/element-editors/base-editor.test.ts, "BUG-055: reads
  the outline background at x and y, clamped to the canvas" (fails with
  the old code: reads [199, 99] instead of [10, 20]).
- Parity exceptions: none. editor-tools/eledit/adaptive-outline-white and
  adaptive-outline-dark give the same screenshots in the new app (re-run
  against the fixed build).

## BUG-056 After an editing session ends mid-composition, editing keys do nothing

Old code: chunk.vendor.js module 752 (GInlineTextEditor deactivate 102926,
_compStart 103462, _compEnd 103470).

- Reproduce: start an IME composition in an inline text editing session
  and end the session (click outside, Escape) before committing it, then
  edit the same text again.
- Old: deactivate released the input box before compositionend arrived,
  so the composition stayed on. The text editor reuses the same inline
  editor, and in the next session every key went through the composition
  branch: Backspace, Enter, Delete, Up/Down and Tab did nothing until a
  new composition started and ended; Left/Right/Home/End used the stale
  composition counters (Q-185).
- New: deactivate ends the composition state (composition off, counters
  0), so the next session starts like a fresh one.
- Test: src/editor/element-editors/inline-text-editor.test.ts, "BUG-056:
  composition state survives deactivation". It replays the old app's
  recording of that name against the steps in
  inline-text-editor.fixed.json, which equal the recording up to the
  deactivate step; from there the composition is off and its counters 0,
  Backspace deletes the character before the caret, Enter inserts a line
  break and Left moves the caret by one. Fails with the old code (comp
  true after deactivate).
- Parity exceptions: none. editor-tools/extra/ime-composition commits its
  composition before the session ends and gives the same output.

## BUG-057 A page drop target is never shown highlighted

Old code: chunk.vendor.js module 334 (GSelectTool._updateSelectionTransform),
lines 60222-60254, cleanups at 60277 and 60281.

- Reproduce: in the multi-page view, drag an element from one page over
  another page, and then back over its own page.
- Old: the page drop target was gathered and highlighted, and then the
  image mask cleanup walked the whole scene with an empty target list and
  cleared the page's highlight in the same step. The drop worked, but the
  page never showed as the target (Q-203). Back over the own page the
  target list wasn't recomputed, so the last target stayed: a release
  there still moved the element into the other page, outside its bounds.
- New: the image mask cleanup counts the page targets as targets too, so
  the target page stays highlighted during the drag and loses the
  highlight on the drop. Back over the own page there is no page target
  any more: the other page loses its highlight and a release there only
  moves the element on its own page.
- Test: src/editor/tools/select-tool-drop.test.ts, "BUG-057: moves the
  element into the page under the pointer, highlighting it while
  dragging" (fails with the old code: the page isn't highlighted) and
  "BUG-057: drops the page target when the pointer goes back over the own
  page" (fails with the old code: the page stays the target, highlighted,
  and the element is moved into it).
- Parity exceptions: none. No recorded scenario drags an element onto
  another page. The page label drags (editor-tools/eledit/page-label-*)
  keep the active page under the pointer, where the list is now empty
  instead of null; that gives the same drop and the same flags.

## BUG-058 Knife: Space during a drag throws the point off by the scroll

Old code: chunk.vendor.js module 757 (GKnifeTool._updatePointProperties),
lines 105290-105318.

- Reproduce: with the knife tool, press and drag out the cut line and
  hold Space while dragging. The app view is always scrolled (the page is
  centred), so this happens on every move.
- Old: the point's own coordinates plus the pointer delta were passed to
  _updatePoint, which reads its argument as a view position. In a
  scrolled view the line's point flew off by the scroll, as the pen's did
  (BUG-046); zoom broke it as well.
- New: the point is mapped to view space first (through the knife's
  transform from native coordinates), the pointer delta is added there,
  and the returned view position is compared with that same view point.
- Test: src/editor/tools/knife-tool.test.ts, "BUG-058: moves the line's
  point by the pointer delta in a scrolled view too" (fails with the old
  code: [-230, 60] instead of [170, 260]).
- Parity exceptions: none. No recorded knife scenario holds Space.

## BUG-100 A .gvdesign without a scene, or with cut-off JSON, stays Loading forever

Old code: designer.browser.dev.js module 163, GDocument.deserializeData
(lines 6486-6512); chunk.vendor.js module 894, GNode.deserializeAsync.

- Reproduce: open a .gvdesign whose JSON is cut off
  (parity/corpus/edge/files/invalid-json.gvdesign), empty, or holds
  something other than a scene: a JSON array of shapes, a group or shape
  root, a root of an unknown class, a scene without pages.
- Old: the document stays Loading forever with no message. Cut-off or
  empty JSON and roots without children never finish their restore,
  because deserializeAsync only calls back once its time-sliced executor
  ran a list of children. A restore that does finish with something other
  than a scene reaches `isCloudSynchronization()`, which only scenes have,
  and the TypeError ends the promise executor without settling it. The
  LoadFailed branch sits inside the `i && (...)` guard and can never run.
  A scene with a top-level child of an unknown class throws inside a time
  slice and also stays Loading (QUESTIONS.md Q-118).
- New: the root is checked before the restore. When the text is empty, is
  not valid JSON, has a root that isn't a scene, or a scene without
  children or with a top-level child of an unknown class, loading rejects
  with a NoSceneError; the document shows "text.error-reading-file" (as for
  a file that can't be read) and goes to LoadFailed. A restore that throws
  does the same. Valid files open exactly as before: the check only parses
  the JSON once more and looks at the root and its direct children; an
  unknown class deeper down (unknown-type.gvdesign) still opens.
- Test: src/io/gvdesign/load.test.ts, "rejects JSON that is cut off
  (BUG-100)", "rejects %s before restoring it (BUG-100)" and "rejects %s
  (BUG-100)" for the scene cases, plus "still opens a scene whose page
  holds an element of an unknown class"; src/app/document/document.test.ts,
  "fails the load with a message for %s (BUG-100)". All BUG-100 tests time
  out as pending with the old code.
- Parity exceptions: parity/exceptions/BUG-100.json. Only
  corpus/edge/invalid-json/state records the old behaviour (status
  "loading"). Its `.fixed` file has the LoadFailed status instead ("11",
  which the corpus hook has no name for) and is otherwise the same
  (checked with diff).

## BUG-101 Merging equal clip paths on import keeps only the first child of the second

Old code: designer.browser.dev.js module 163, the import optimiser
(function Q, lines 8374-8398; the loop at 8393).

- Reproduce: open, place or drop a PDF, AI or EPS file in which two
  sibling paths with the same geometry and style follow each other and
  both have children (clip paths, whose clipped content is their
  children), the second one with more than one child. The optimiser that
  runs after every PDF, AI and EPS import merges the second path into the
  first.
- Old: the loop that moves the second path's children reads getNext() of
  the child it has just appended to the first path, which is then the
  last child and has no next. Only the first child moves; the second path
  is removed with all its other children, and that content is gone from
  the document.
- New: every child of the second path moves into the first, in order.
  Paths without children, and merges where the second path has one
  child, give the same result as before.
- Test: src/app/document/import.test.ts, "moves every child of the merged
  path, in order (BUG-101)" (fails with the old loop: the first path has
  2 children instead of 4).
- Parity exceptions: none (parity/exceptions/BUG-101.json lists no
  scenarios). Checked by running every import-export/import open, place and drop
  scenario for PDF, AI, EPS and PS files against the new app with the
  fix, including the ones not enabled yet: the documents equal the old
  recordings (drop/pdf-plain.pdf, drop/eps-gradient.eps and their .doc
  scenarios, open/pdf-plain.pdf, pdf-images.pdf, pdf-vector-2pages.pdf,
  eps-gradient.eps, eps-shapes.eps, eps-image-hex.eps, place/eps-shapes.eps,
  place/pdf-vector-2pages.pdf and the rest), so no fixture has such a
  merge. The scenarios that failed did so on dialogs the new app doesn't
  show yet (the missing-fonts and error dialogs), not on the document;
  open/ai-saved-as-pdf and its .state timed out waiting for the
  missing-fonts dialog before the document was read.

## BUG-102 A broken or encrypted PDF never finishes loading

Old code: chunk.vendor.js module 1393, GPDFImport.import
(`A.getDocument(...).then(function (e) { ... })` without a rejection
handler, and the same for getPage); designer.browser.dev.js module 163,
the PDF and AI branches of GDocument.load (lines 7202-7207) and of the
place import.

- Reproduce: open, place or drop a PDF that pdf.js can't parse
  (parity/fixtures/import/pdf/broken.pdf) or one that needs a user
  password (encrypted-user-password.pdf).
- Old: the import's callback is never called for a document pdf.js
  rejects, so a PDF imported without the AI check (place, paste and drop)
  keeps its progress shown and never arrives, with no message. Open goes
  through the AI check, which
  does catch the rejection: its callback hands the error object to the
  message dialog, which shows an empty text with OK, and the document
  stays Loading behind it (QUESTIONS.md Q-104).
- New: a rejected document or page calls back with pdf.js's error and
  ends the import's worker. Open shows "text.error-reading-file" ("Can't
  open file. Please make sure that the file exists...") and sets
  LoadFailed; place shows the same message. Valid PDFs are not affected.
- Test: src/io/import/pdf/pdf-import.test.ts, "PDFImport.import for a PDF
  pdf.js can't open (BUG-102)" (both cases stay pending with the old
  code); src/app/document/open-import.test.ts, "opening a PDF that pdf.js
  can't open (BUG-102)" (no status and the error object as the message
  with the old code).
- Parity exceptions: parity/exceptions/BUG-102.json.
  io-import-pdf-eps/pdf/broken-pdf and
  io-import-pdf-eps/pdf/encrypted-user-password-pdf: the old recording has
  `called: false` and no error; the `.fixed` files equal it except
  `called: true` and pdf.js's error (InvalidPDFException,
  PasswordException), checked with diff. The ai-check scenarios record the
  AI check, which already reported the error, and stay as they are.
  Pending: import-export/import/open/pdf-broken.pdf.state (the old empty
  dialog and Loading).

## BUG-103 Sketch layer effects are dropped

Old code: chunk.vendor.js module 794 (sketchshape, the effects loop at
lines 109422-109430), module 597 (sketcheffect) and modules 1123-1126 (the
effect classes).

- Reproduce: open a Sketch file whose layers have shadows, inner shadows,
  a gaussian or zoom blur or colour controls
  (parity/fixtures/import/sketch/styles-v49.sketch).
- Old: the importer made each effect with `new Effect(data)` and called
  `applyTo(node)`, but never `parse()`, which is what creates the engine
  effect. `applyTo` found nothing to add, so every shadow, blur and colour
  adjustment was lost without a warning. Only a background blur showed a
  trace, the background fill layer its applyTo adds by itself
  (QUESTIONS.md Q-098).
- New: each effect is parsed before it is applied. Drop and inner shadows,
  gaussian, zoom and background blurs and colour controls arrive as the
  matching Gravit effects; one that is disabled in Sketch is imported
  hidden. A disabled blur still imports nothing, as the blur class
  intends.
- Test: src/io/import/sketch/sketch-import.test.ts, "Sketch layer effects
  (BUG-103)" (with the old code no layer has any effect).
- Parity exceptions: parity/exceptions/BUG-103.json,
  io-import-sketch/styles-v49. Its `.fixed` file equals the old recording
  except that the layers blur-gauss, blur-zoom, blur-bg and shadows have an
  effects list (a GGLBlurEffect, a GGLZoomBlurEffect, a clipping
  GGLBlurEffect, and a colour adjustment, two drop shadows, the second
  hidden, and an inner shadow) where the old one had only the empty list's
  id; checked with a diff of the expanded JSON. No other enabled Sketch
  fixture has effects; the whole io-import-sketch suite passes otherwise.

## BUG-104 Sketch overrides replace the wrong layer

Old code: chunk.vendor.js module 796 (sketchbase), replaceChild (lines
109568-109583), called by the symbol instance's override handling
(module 1140).

- Reproduce: open a Sketch file with symbol instances that override an
  image or a nested symbol, or remove a nested symbol
  (parity/fixtures/import/sketch/symbols-v49.sketch: I-scaled, I-nested,
  I-remove).
- Old: the test in replaceChild was inverted. When the overridden layer
  was not a direct child, the first direct child was replaced (the index
  was never set, and `splice(undefined, 1, ...)` starts at 0); when it was
  a direct child, the search went on in the children instead. So the image
  override of I-scaled replaced the background shape with a second
  picture, the nested override of I-nested replaced the oval with a second
  copy of the nested symbol, and I-remove removed the oval and kept the
  symbol it should have removed (QUESTIONS.md Q-099).
- New: replaceChild replaces the matching direct child at its own index
  (or removes it), searches the children only when it isn't one, and
  reports whether it found the layer. I-scaled keeps its background and
  shows the second image in its picture, I-nested has the oval and the
  nested symbol with its text override, I-remove has the oval only.
- Test: src/io/import/sketch/sketch-model.test.ts, "replaces a direct
  child at its index (BUG-104)", "replaces a deeper layer in its own
  parent (BUG-104)" and "replaces nothing for a layer it doesn't hold
  (BUG-104)" (all three fail with the old test).
- Parity exceptions: parity/exceptions/BUG-104.json,
  io-import-sketch/symbols-v49, symbols-v49-ignore-symbol-page and
  symbols-v49-late-fonts. The `.fixed` files equal the old recordings
  except in the instances I-scaled, I-nested and I-remove on Page 1 (and
  the renumbered ids after them), where they hold the layers described
  above; checked with a layer tree (class, name, fill kind) of old and new
  output. symbols-edge-v49 does not change.

## BUG-105 Sketch boolean groups that start with a union are merged with one operation

Old code: chunk.vendor.js module 1213 (sketchshapegroup), appendTo, the
mixed-operation check at lines 242909-242912.

- Reproduce: open a Sketch file with a boolean group whose first layer
  is a union and a later one another operation, for example union then
  subtract (parity/fixtures/import/sketch/booleans-v49.sketch, group
  B-union-sub).
- Old: the first operation was kept in a variable and tested with
  `if (first)`. Union is 0, which is falsy, so the next operation became
  "the first" instead of being compared; union then subtract counted as
  uniform and the group was merged with the first layer's union
  (QUESTIONS.md Q-101).
- New: the check compares with null, so such a group counts as mixed and
  is merged step by step like the other mixed groups: union then subtract
  gives the first shape minus the second.
- Test: src/io/import/sketch/sketch-import.test.ts, "imports booleans-v49
  as recorded", which now reads its `.fixed`
  recording (fails with the old check: the two paths of B-union-sub have
  no `bool`).
- Parity exceptions: parity/exceptions/BUG-105.json,
  io-import-sketch/booleans-v49. The `.fixed` file equals the old
  recording except that the two paths of B-union-sub have `"bool": 4`
  (subtract), like the paths of B-sub; checked with diff.

## BUG-106 Sketch "Regular" fonts import as italic

Old code: chunk.vendor.js module 1136 (sketchtext), composeQuery (lines
240408-240409).

- Reproduce: open a Sketch file with text in a Regular face, such as
  OpenSans-Regular (parity/fixtures/import/sketch/text-v49.sketch).
- Old: the style was read with `/normal|italic|oblique|regular/i` and
  everything but "normal" became italic, so "OpenSans-Regular" was looked
  up and set as Open Sans italic. Almost every Sketch text uses a Regular
  face (QUESTIONS.md Q-102).
- New: a name that contains "italic" or "oblique" anywhere is italic,
  every other name is upright. "OpenSans-Regular" is Open Sans normal 400,
  "Lato-RegularItalic" stays italic. Weights are read as before.
- Test: src/io/import/sketch/sketch-patterns.test.ts, "reads
  \"OpenSans-Regular\" upright (BUG-106)" (the other recorded names still
  give the old module's answer) and "reads the style of %s as %s
  (BUG-106)". Both fail with the old code.
- Parity exceptions: parity/exceptions/BUG-106.json. In
  io-import-sketch/text-v49, text-valid-v49, symbols-edge-v49,
  symbols-v49, symbols-v49-ignore-symbol-page and symbols-v49-late-fonts
  the `.fixed` files differ from the old recordings (for the symbols ones,
  from the BUG-104 output) only in "fontStyle": "normal" instead of
  "italic" for the OpenSans-Regular runs and the font query
  "OpenSans-Regular/Open Sans/400/N" instead of ".../I". In
  text-v49-late-fonts and text-valid-v49-late-fonts only the query list
  changes: the Regular query is upright, and OpenSans-Light, which asks
  for the same Open Sans normal 400, is no longer a query of its own
  because the font search asks once per family, style and weight. Checked
  with a diff of the expanded JSON.

## BUG-107 Sketch borders always import as Inside

Old code: chunk.vendor.js module 439 (sketchelement), line 70841:
`t.setProperty("_ba", _[o.position || 1])` with `o` the layer's style.

- Reproduce: open a Sketch file with centred or outside borders
  (parity/fixtures/import/sketch/styles-v49.sketch, layer "borders").
- Old: the alignment was read from the style's `position`, which Sketch
  never writes (it keeps the position on each border), so every border
  imported as Inside; a centre position (0) would have become Inside
  through `|| 1` as well (QUESTIONS.md Q-103). Centred and outside
  strokes moved inwards.
- New: each border's own position gives its alignment (0 Center, 1
  Inside, 2 Outside); a border without a position, or with an unknown
  one, is Inside as before.
- Test: src/io/import/sketch/sketch-import.test.ts, "Sketch border
  positions (BUG-107)" (the old code gives four Insides); "imports
  primitives-v49 as recorded" now reads its `.fixed` recording.
- Parity exceptions: parity/exceptions/BUG-107.json.
  io-import-sketch/styles-v49 (its `.fixed` file from BUG-103 changed
  further): the borders layer's first border (position 0) loses its `"_ba": "I"`
  (Center is the default and isn't written) and the third (position 2)
  and the oval-styled border (position 2) get `"_ba": "O"`.
  io-import-sketch/primitives-v49: one border with position 0 loses its
  `"_ba": "I"`. Nothing else differs (checked with a diff of the expanded
  JSON).

## BUG-108 A HEIC that fails to convert leaves the tab Loading

Old code: designer.browser.dev.js module 163, the HEIC branch of
GDocument.load (line 7337) and of placeOrImport (line 7851).

- Reproduce: open a .heic file the converter can't read (a damaged or
  unsupported HEIC, or any file renamed to .heic), or place, paste or drop
  one.
- Old: the conversion's rejection was only logged to the console. Open
  left the document Loading for good with no message; place did nothing
  and said nothing.
- New: open shows "text.error-reading-file" and sets LoadFailed; place
  shows the same message. HEICs that convert are not affected.
- Test: src/app/document/open-import.test.ts, "opening a HEIC that can't
  be converted (BUG-108)" (no status and no message with the old code).
  The place branch has the same two-line change and no unit test of its
  own (placeOrImport needs a whole document and editor).
- Parity exceptions: none (parity/exceptions/BUG-108.json lists no
  scenarios). The recorded HEIC scenarios (open, place and
  io-import-pdf-eps bitmap of raster/photo.heic) use a HEIC that converts.

## BUG-109 Any exception in the PostScript worker makes the EPS import wait 300 s

Old code: public/ps.worker.js onmessage and the parser's read loop in
public/pscore.js (no try/catch anywhere in the run).

- Reproduce: open, place or drop an EPS or PS file that makes the worker
  throw, for example the circle idiom `x y r 0 360 arc closepath`
  (parity/fixtures/import/eps/arc-closepath.eps), an `atan`, an LZW or
  ASCII85 string filter, a mesh shading, or an image with PS objects as
  operands.
- Old: the exception ended the worker's run without another message: no
  "done", no error. The page waited for its 300-second timeout, then
  showed "The file can't be loaded in a timely manner" (error "03").
- New: the worker catches an exception in the run and in each later time
  slice, posts error "04" ("The file can't be loaded.") and done, and
  closes like at the end of a file. The page then ends the import at once
  with what was drawn so far, as it already did for error "04" from
  `quit`. What makes the worker throw is unchanged here; the circle idiom,
  atan, the filters and the shadings have their own entries.
- Test: src/workers/ps/interpreter.recorded.test.ts. The corpus programs
  whose old run threw (43 of them) are compared with `.fixed.json`
  recordings, and "%s: the fixed recording ends with error 04 and done
  where the old worker threw" checks each of them: every variant equals
  the old recording up to the exception, which is the old run's last
  message, and then has exactly error "04" and done (variants that didn't
  throw are equal). With the old loop the 129 program runs fail with an
  exception instead.
- Parity exceptions: parity/exceptions/BUG-109.json.
  io-import-pdf-eps/eps/arc-closepath-eps, arc-closepath-eps-text,
  shapes-ps, shapes-ps-text, gfx-imagemask-ps and shadings-eps: the old
  recording ends at the hook's timeout (`called: false`, no node). The
  `.fixed` files have the same progress and `called: true`, error "0" with
  the message "The file can't be loaded." and the group drawn before the
  exception; nothing else differs. import-export/import/open/
  eps-worker-exception-hangs falls under BUG-110, since that file no
  longer throws.

## BUG-110 `x y r 0 360 arc closepath` breaks the EPS import

Old code: public/pscore.js arc, arcn and closepath.

- Reproduce: open, place or drop an EPS or PS file that draws a circle
  with the usual idiom `newpath x y r 0 360 arc closepath fill`
  (parity/fixtures/import/eps/arc-closepath.eps, misc/shapes.ps).
- Old: an arc without a current point started a subpath that had only
  the arc, with no point of its own. closepath read the first segment's
  `coord`, which the arc doesn't have, and threw; the worker's run ended
  there and the import waited for its 300-second timeout (with BUG-109,
  it ended at once with "The file can't be loaded." and only the shapes
  before the circle).
- New: arc and arcn without a current point start the subpath with a
  moveto to the arc's first point, as PostScript does. closepath then
  closes back to that point, and the rest of the file imports. Arcs that
  start a subpath without closepath get the same moveto; the page's path
  builder already started such a subpath at that point, so their imported
  shapes don't change (shapes-eps, paths and the other arc scenarios give
  the same output).
- Test: src/workers/ps/interpreter.recorded.test.ts. gfx-closepath-arc.ps,
  fixture-arc-closepath.eps and fixture-shapes-ps.ps now run to their end
  and fixture-shapes.eps, gfx-arcs.ps and paths.eps post the added
  moveto; their `.fixed.json` recordings are checked by "%s: the fixed
  recording differs from the old one only by the moveto before an arc":
  without the movetos that start an arc's subpath, each recording equals
  the old one up to where the old run threw, and the runs that threw now
  end with done and no error. All six fail with the old arc.
- Parity exceptions: parity/exceptions/BUG-110.json.
  io-import-pdf-eps/eps/arc-closepath-eps, arc-closepath-eps-text,
  shapes-ps and shapes-ps-text (whose `.fixed` files came from BUG-109):
  the import now reads the whole file. Against the old recording only
  `called`, `error` ("0", no message), `progress` (continues to 100) and
  the group differ; the group has the shapes of the BUG-109 output
  followed by the circle and everything after it.
  import-export/import/open/eps-worker-exception-hangs (`.fixed` recorded
  on CI) opens the file instead of hanging: the document is Ready with a
  300 x 185 page, and the missing fonts dialog asks about its Helvetica
  text where the old app showed "File loading is canceled".

## BUG-111 atan throws in the PostScript worker

Old code: public/pscore.js atan, which calls `this.radianToDegree` on the
core (only the CTM helper has it).

- Reproduce: open, place or drop an EPS or PS file that uses `atan`
  (src/workers/ps/__fixtures__/corpus/basic-atan.ps: `1 1 atan`).
- Old: the call threw a TypeError, the worker's run ended and the import
  waited for its timeout (since BUG-109 it ends at once with "The file
  can't be loaded." and what was drawn before).
- New: atan returns the angle in degrees, 0 to 360, as PostScript
  defines it: `1 1 atan` is 45, `0 1 atan` is 0, `-1 0 atan` is 270.
- Test: src/workers/ps/interpreter.recorded.test.ts with the `.fixed.json`
  recordings of basic-atan.ps and math-stack.ps, checked by "%s: the
  fixed recording equals the old one up to the atan, then runs to the
  end": each equals the old recording up to where the old run threw and
  then reports the angles (45 for `1 1 atan`, 0 for `0 1 atan`) and the
  rest of the program. Both fail with the old atan.
- Parity exceptions: none (parity/exceptions/BUG-111.json lists no
  scenarios). No EPS or PS fixture of the parity suites uses atan.

## BUG-112 rectfill mirrored, rectstroke missing, rectclip wrong, dashes lost

Old code: public/pscore.js rectfill, rectstroke and rectclip; the page's
rectfill handler in chunk.vendor.js module 1404 (GEPSParser).

- Reproduce: open, place or drop an EPS or PS file that uses rectfill,
  rectstroke or rectclip with a CTM other than the identity, for example
  parity/fixtures/import/eps/shapes.eps (`20 120 100 60 rectstroke`, a
  rectfill in a translated and scaled space) or any file whose page
  setup flips or scales the coordinates, which almost every EPS does.
- Old: rectfill posted its user-space x, y, width and height, and the
  page drew a Rectangle there without the CTM, so the rectangle came out
  mirrored or in the wrong place and size, and outside the clip. The
  array form of rectfill did nothing. rectstroke only checked and dropped
  its operands, so its rectangles were missing. rectclip offset three of
  its corners by the current point instead of x and y.
- New: rectfill and rectstroke build closed rectangle paths mapped
  through the CTM and paint them with the normal fill and stroke (current
  color, clip, line width, joins and dashes), without touching the
  current path; both take four numbers or an array of them, rectstroke
  also an optional matrix (accepted; the pen is not transformed by it).
  rectclip clips to the corners x, y, x + width, y + height. The page's
  rectfill handler is no longer called. Not done here: a dashed stroke
  arrives with its dash array (`_bds [6 3]` on the border) but the
  rendered import still draws it solid; that is in the renderer, not in
  the import, and is left for the engine.
- Test: src/workers/ps/interpreter.recorded.test.ts. The 142 corpus
  programs that use rectfill (most of them print their results with it)
  get `.fixed.json` recordings. "%s: the fixed recording fills a
  rectangle path where the old one posted rectfill" checks the 114 that
  only BUG-112 changes: with every old rectfill replaced by the fill of
  its rectangle under the default CTM, the old recording equals the fixed
  one. The checks of BUG-109, BUG-110 and BUG-111 map the old rectfills
  the same way and ignore the strokes of rectstroke, which the old
  worker never posted. Programs whose rectangles that map can't express
  (a changed CTM, a clip, rectstroke or rectclip of their own, the array
  form, NaN sizes) are listed in RECTS_BEYOND_DEFAULT_CTM and compared
  with their recordings only; their messages were checked by hand: the
  same stream with fills and strokes of the CTM-mapped rectangles.
  fixture-shapes.eps and paths.eps are among them, so the BUG-110 moveto
  check now covers four programs instead of six. With the old operators
  426 recorded runs fail. src/workers/ps/jpeg.test.ts reads the bytes its
  program dumps with rectfill from the fills instead.
- Parity exceptions: parity/exceptions/BUG-112.json, 16
  io-import-pdf-eps/eps scenarios (listed there). In each `.fixed` file
  the old Rectangle nodes are paths with the same fill at the CTM-mapped
  corners, rectstroke adds stroked paths, the array form adds its
  rectangles (several rectangles in one fill as a compound path), and
  gfx-rectclip-ps's clip path has the right corners; checked by counting
  the node classes and reading the diffs of the expanded JSON (for
  shapes-eps: the rectangle becomes a filled path and the rectstroke adds
  a stroked one with the file's line width). The import-export open
  scenarios of eps-shapes.eps (.fixed recorded on CI) differ the same way,
  and the page they open is 185 instead of 370 high and its content 5
  lower. Pending: the place scenario.

## BUG-113 Cancelling an EPS import leaves the document Loading

Old code: chunk.vendor.js module 1403 (GEPSImport, the cancel handler)
and designer.browser.dev.js module 163 (the EPS branch of GDocument.load).

- Reproduce: open an EPS file that takes long (or, before BUG-109 and
  BUG-110, one that made the worker hang, such as
  parity/fixtures/import/eps/arc-closepath.eps) and press Cancel on the
  loading overlay.
- Old: the cancel stopped the worker and showed "File loading is
  canceled.", but the import's draw callback never came, so nothing set
  a status: the tab stayed Loading behind the dialog
  (import-export/import/open/eps-worker-exception-hangs records
  afterCancel Ready, Loading), and the fonts stayed in their import mode.
- New: the open's cancel also undoes the import's font handling and sets
  LoadFailed, so the tab shows that the file wasn't loaded. Place already
  ended its progress on the cancel message and is unchanged.
- Test: src/app/document/open-import.test.ts, "cancelling an EPS import
  (BUG-113)" (no status and no font post-processing with the old code).
- Parity exceptions: none. import-export/import/open/
  eps-worker-exception-hangs cancelled arc-closepath.eps while it hung,
  which it no longer does after BUG-110 (its `.fixed` file is listed
  there); recording a cancel needs another way to keep an import
  running.

## BUG-114 Text set with xshow, yshow, xyshow and charpath stacks at the start point; stroked fonts are filled

Old code: public/pscore.js, PSCore.prototype._show (the outlined-glyph
loop).

- Reproduce: open an EPS or PS file with outlined text (a Type 1 font
  defined in the file, or "Outline fonts" on) that uses charpath for more
  than one glyph, or a font with PaintType 2 (stroked outlines).
- Old: in the outlined path only show, ashow, widthshow and awidthshow
  moved to the next glyph, so charpath put every glyph at the start
  point, on top of each other, and left the current point there. The
  paint type was read as `paintType` (lowercase), which fonts don't have,
  so a PaintType 2 font was filled instead of stroked.
- New: charpath advances by each glyph's width like show and leaves the
  current point after the text; a PaintType 2 font is stroked with its
  StrokeWidth. xshow, yshow and xyshow already advanced by their widths in
  the outlined path (the corpus recordings show-outlined-xshow, -yshow and
  -xyshow have each glyph at its own position) and are unchanged; with
  plain text the whole string still goes to the page as one show call, so
  their widths are not applied there (QUESTIONS.md Q-110 keeps that).
- Test: src/workers/ps/show.test.ts, "outlined text (BUG-114)": a
  PaintType 2 font without the lowercase key is stroked, and charpath of
  "AB" starts the second glyph right of the first and leaves the current
  point after it (both fail with the old code). The corpus programs
  show-outlined-charpath-false.ps and -true.ps get `.fixed.json`
  recordings that differ from the old ones only in the second glyph's
  coordinates. font-type1-stroked.ps doesn't change: its font also
  defines the lowercase key.
- Parity exceptions: none (parity/exceptions/BUG-114.json lists no
  scenarios). No EPS fixture of the parity suites uses charpath or a
  PaintType 2 font; the io-import-pdf-eps suite gives the same output.

## BUG-115 PostScript filters lose or corrupt data (LZWDecode never works)

Old code: public/pscore.js, the SubFileDecode, ASCII85Decode and
LZWDecode entries of the Filter resource dict, and readstring.

- Reproduce: open an EPS or PS file whose data goes through LZWDecode
  (LZW-compressed images), an ASCII85Decode filter on a string, or a
  SubFileDecode or ASCII85Decode filter read with readstring
  (src/workers/ps/__fixtures__/corpus/filter-lzw.ps, filter-ascii85*.ps,
  filter-subfile-*.ps).
- Old: LZWDecode read an undeclared global (`currentValue`) on its first
  byte and threw, so no LZW data ever decoded. ASCII85Decode called
  `getChar` on its source, which strings don't have, so a string source
  threw; it also put the `>` of `~>` through its tuple check and reset
  its tuple on every call. SubFileDecode read a new source byte on every
  call, even while bytes from an earlier partial EOD match were queued.
  readstring appended `getChar()` of the end of a filter, so every filter
  read to its end gave one NUL byte too many (filter-ascii85.ps read
  "Hello World!\0", filter-subfile-eod.ps "\nabcEN xyz\0").
- New: LZWDecode decodes (the PDF specification's example
  `<800B6050220C0C8501>` gives "-----A---B"). ASCII85Decode reads bytes,
  so strings work, keeps its tuple across calls and ends at `~>`.
  SubFileDecode reads ahead only as far as it needs to match the EOD
  string and passes a counted occurrence through unchanged. readstring
  stops at the end of its source without adding a byte. ReusableStreamDecode
  still ignores a parameter dict (QUESTIONS.md Q-109 keeps that).
- Test: src/workers/ps/filters.test.ts, "PostScript filters (BUG-115)",
  reads what five corpus programs decode (all five fail with the old
  code). The `.fixed.json` recordings of filter-lzw, filter-ascii85,
  -ascii85-string, -ascii85-onechar, -ascii85-badeod, filter-subfile-eod,
  -subfile-count and filter-reusable-dict differ from the earlier ones
  only in the decoded bytes: the trailing NUL is gone, the LZW and the
  string data are decoded, and after a broken `~x` nothing more is read.
- Parity exceptions: none (parity/exceptions/BUG-115.json lists no
  scenarios). The EPS fixtures of the parity suites don't use these
  filters; the io-import-pdf-eps suite gives the same output.

## BUG-116 Mesh shadings read the wrong dict, ignore string and array data, and never draw triangles

Old code: public/pscolor.js, the mesh branches (shading types 4 to 7) of
PSColor._getGColor and PSColor.BitsReader; chunk.vendor.js module 1404
(GEPSParser getGColor and fill).

- Reproduce: open an EPS or PS file with a mesh shading: a shfill or a
  PatternType 2 pattern of ShadingType 4, 5, 6 or 7, for example
  src/workers/ps/__fixtures__/corpus/color-sh4-rgb.ps,
  color-sh5-lattice.ps, color-sh-pattern-mesh.ps or the array meshes of
  parity/scenarios/io-import-pdf-eps/fixtures/eps/shadings.eps.
- Old: the mesh parameters (BitsPerComponent, BitsPerCoordinate,
  BitsPerFlag, Decode, VerticesPerRow, Function) were read from the dict
  passed in, which for a pattern is the pattern dict, so every mesh
  pattern threw. Data was read only from files: strings read as empty,
  arrays threw on the missing Decode. The triangle vertex reader was
  called without its object and threw on the first coordinate, so no
  free-form or lattice mesh ever drew; a lattice would have joined only
  its first two rows, and one without VerticesPerRow looped forever. With
  a Function no t values were read. Separation and DeviceN meshes posted
  an image without pixels. The page drew only Coons and tensor meshes,
  and of those only CMYK ones: RGB and gray pixels never reached the
  canvas. A mesh pattern became the fill layer's paint.
- New: the parameters come from the shading dict; data can be a file, a
  string or an array (numbers taken as they are, the image spans the
  points' bounds). Free-form triangles and every lattice row are drawn;
  each flag starts on a byte boundary and the flags of a new triangle's
  second and third vertices are ignored, as in the PostScript Language
  Reference and Ghostscript. A Function turns each vertex's t into a
  colour per pixel (function types 0, 2 and 3, or an array of them).
  Separation, DeviceN and CIEBasedABC meshes come out as RGB or CMYK
  pixels; other spaces and a lattice without VerticesPerRow (2 or more)
  give error "01". The page draws meshes of all four types with gray,
  RGB and CMYK pixels, and a mesh pattern goes inside the filled path,
  which clips it. Patch meshes from files in device spaces come out as
  before. Not changed: the mesh is still rasterized over its whole box,
  so cells outside every patch or triangle take the nearest painted
  colour, and the page still ignores a shfill without a clip path
  (QUESTIONS.md Q-NNN).
- Test: src/workers/ps/color-shadings.test.ts, "mesh shadings
  (BUG-116)" (string data, array data, a three-row lattice, a Function
  and a mesh pattern, all failing with the old code), and
  src/io/import/eps/eps-parser.test.ts, "EPSParser mesh images
  (BUG-116)". The corpus programs color-sh-pattern-mesh, color-sh4-cmyk,
  -flag3, -function, -gray, -rgb, -scaled-ctm, -small-bits, -truncated,
  color-sh5-gray-2rows, -lattice and color-sh6-function get `.fixed.json`
  recordings that equal the old ones up to where the old worker threw and
  then draw the mesh and read on to the end; color-sh6-separation's
  differs only in its shfill's image (src/workers/ps/
  interpreter.recorded.test.ts checks both).
- Parity exceptions: none (parity/exceptions/BUG-116.json lists no
  scenarios). io-import-pdf-eps/eps/color-sh6-separation-ps has no clip,
  so the page drops its shfill as before; shadings-eps ends with error
  "04" at its procedure Function before it reaches the meshes.

## BUG-117 Stroke widths and dashes of an EPS ignore the CTM

Old code: public/pscore.js, the stroke operator.

- Reproduce: open an EPS or PS file that strokes under a scaled CTM, for
  example parity/scenarios/io-import-pdf-eps/fixtures/eps/paths.eps
  (`2 2 scale ... 3 setlinewidth stroke`), or a dashed line drawn under
  `0.1 0.1 scale`.
- Old: the worker posts the path in device space, but the line width
  only when stroke adjustment was on (then scaled by the length of the
  mapped unit diagonal), and the dash array and phase always in user
  space. A file drawn under `0.1 0.1 scale` got borders 10 times too
  thick and dashes 10 times too long, which can look solid. The dashed
  curve of shapes.eps (`4 setlinewidth [6 3] 0 setdash 1 setlinecap`)
  is solid in PostScript too: the round caps close the gaps.
- New: stroke scales the line width, the dash lengths and the dash phase
  by sqrt(|det|) of the CTM, as PostScript measures them in user space.
  For a CTM that scales x and y differently that is the geometric mean
  of the two scales (a border has one width; Ghostscript strokes with an
  elliptical pen). Under a uniform CTM, stroke adjustment gives the same
  width as before. The border has no dash offset, so the page still
  leaves out the phase.
- Test: src/workers/ps/stroke.test.ts, "stroke scales width and dashes
  by the CTM (BUG-117)" (scaled and non-uniform CTMs fail with the old
  code). The corpus programs gfx-linestate.ps and paths.eps get
  `.fixed.json` recordings that differ only in one stroke's width and
  dashes each (`[4 2] 1` becomes `[12 6] 3` under a 3x matrix; 3 becomes
  6 under `2 2 scale`).
- Parity exceptions: parity/exceptions/BUG-117.json,
  io-import-pdf-eps/eps/paths-eps. The border of the line stroked under
  `2 2 scale` (from 20,280 to 80,280 in device space) has `_bw` 6
  instead of 3. Nothing else differs.

## BUG-118 EPS line joins 1 and 2 are swapped

Old code: chunk.vendor.js module 1404 (GEPSParser, the stroke handler).

- Reproduce: open an EPS or PS file that strokes after `1 setlinejoin`
  or `2 setlinejoin`, for example
  parity/scenarios/io-import-pdf-eps/fixtures/eps/paths.eps.
- Old: the page mapped line join 1 to bevel and 2 to round. In
  PostScript 1 is round and 2 is bevel, so round corners came out cut
  off and bevelled ones rounded.
- New: 0 is miter, 1 round and 2 bevel.
- Test: src/io/import/eps/eps-parser.test.ts, "EPSParser stroke joins
  (BUG-118)" (joins 1 and 2 fail with the old code).
- Parity exceptions: parity/exceptions/BUG-118.json,
  io-import-pdf-eps/eps/paths-eps. The seven borders stroked after
  `1 setlinejoin` have `"_blj": "round"` instead of `"bevel"`. Nothing
  else differs.

## BUG-070 Rotated arcs come out almost unrotated

Old code: chunk.vendor.js module 1392, arcToBezier, lines 248961-248962.

- Reproduce: import (open, place or paste) an SVG with a rotated
  elliptical arc, for example `<path d="M20 170 a20 10 45 0 1 40 0"/>`.
- Old: the path parser turns the arc's x-axis rotation from degrees into
  radians, and arcToBezier converted it again (`* 2π / 360`), so the
  rotation came out about 57 times too small and the arc was drawn almost
  unrotated.
- New: arcToBezier takes the rotation as radians, so the arc has the
  rotation the SVG asks for. Unrotated arcs are unchanged.
- Test: src/io/import/svg/helpers.test.ts, "takes the rotation in radians
  (BUG-070)" (the recorded old segments of the arcs given in degrees now
  come out for the same rotation in radians) and "draws a quarter-turned
  ellipse upright (BUG-070)". Both fail with the old conversion.
- Parity exceptions: io-import-svg/paths-svg, shapes-svg, shapes-svgz and
  shapes-svg-base-size, the fixtures with rotated arcs. Each `.fixed` file
  differs from the old output only in the points of the paths with a
  rotated arc. Checked against the old app: importing the same fixtures
  with each rotation r replaced by r * 180 / π (so the old double
  conversion lands on the right angle) gives exactly the `.fixed` output,
  apart from the random ids. import-export/import/open/svg-shapes.svg and
  its render (`.fixed` recorded on CI) differ the same way, in one path.
  Pending: import-export/import/place/svg-shapes.svg and svg-shapes.svgz.

## BUG-071 SVG import never finishes when a font is asked for after another resolved

Old code: chunk.vendor.js module 1391, the font provider queue
(svg.fontProvider.queryFirst, lines 245110-245135) and the font
listeners (_resolvedFont and addFontToResolve, 245165-245185 and
245258-245264).

- Reproduce: import an SVG with a text whose font family the font
  provider doesn't know, for example
  `<text font-family="Qwxzv Unknown">No such family</text>`, or one with
  an @font-face icon font the app can't load. Or import texts whose fonts
  resolve at different times, so that one font is only asked for after
  another has loaded.
- Old: the import never called back and the tab stayed Loading. Two
  slips caused it. The provider queue began a job with the first query
  and ended it only when no query was left after the answer was handed
  out; a text whose family got no answer asks again for the default
  family from inside that answer, which began a second job and left the
  first one open for good. And the font listeners went on with the first
  font and came off once none was left, but the flag that says they are
  on was never reset, so a font asked for after that was never answered.
- New: the queue ends its job with the last answer even when an answer
  asks again (the new query has its own job), and the listeners go on
  again for a font asked for after they came off. Such texts import with
  the default font, as the old code intended.
- Test: src/io/import/svg/svg-parser.test.ts, "BUG-071: a font query
  asked again from the last answer" and "BUG-071: fonts asked for after
  another font resolved". Both fail with the old code (the job count
  stays at 1; the later font is never answered and the wait ends too
  early).
- Parity exceptions: io-import-svg/text-unknown-family-svg and
  font-face-svg-svg. The old app recorded `called: false` and no node;
  the `.fixed` files have the finished import. Checked against the old
  app: the same fixtures with every family replaced by Open Sans (which
  takes the same path without the fallback query) give exactly the
  `.fixed` node, apart from the random ids; only the recorded provider
  queries differ, by the query for the unknown family.

## BUG-072 Font queries are keyed "[object Object]", so families get each other's answer

Old code: chunk.vendor.js module 1391, svg.fontProvider.queryFirst,
lines 245110-245135.

- Reproduce: import an SVG with two texts in different font families (or
  weights or styles), with a font provider that answers asynchronously,
  as the app's font library search does. For example a text in an
  unknown family next to one in "Robotto", which the provider maps to a
  library family.
- Old: the queue that collects the queries to the font provider keyed
  them by `family_style_weight`, but built the key from the query object
  itself, so every key was "[object Object]_undefined_undefined". While
  one query was out, every later one waited for it and got its answer:
  the second family was never asked for, and bold or italic texts got the
  weight and style of the first query.
- New: queries are keyed by family, style and weight. Queries for the
  same font still share one request and one answer.
- Test: src/io/import/svg/svg-parser.test.ts, "asks for each family on
  its own and answers it with its own answer (BUG-072)" (fails with the
  old key: the provider is asked only once).
- Parity exceptions: io-import-svg/font-fallback-svg, text-svg,
  text-encodings-svg, text-layout-svg and text-unknown-family-svg. The
  `.fixed` files ask the provider for each family, weight and style, and
  the texts get their own answer: "Robotto" becomes Parity Serif, bold
  and italic texts keep `_tfw`/`_tfs`. Checked against the old app: with
  the scenario's provider made synchronous (so nothing waits in the old
  queue) the old app gives exactly the `.fixed` nodes, apart from the
  random ids; only the recorded query lists differ, because the old app
  then asks again for queries the new queue shares.
  import-export/import/open/svg-text.svg and its render (`.fixed` recorded
  on CI) differ the same way: the bold text and its italic span keep
  weight 700 and italic. import-export/import/open/svg-font-fallback.svg
  gives the old output and needs no exception.

## BUG-073 `<switch>` imports every child

Old code: chunk.vendor.js module 1391, svg.Element.switch, line 246421
onwards.

- Reproduce: import an SVG with a `<switch>` holding alternatives, for
  example `<switch><rect .../><circle .../></switch>` or the common
  `<switch><foreignObject .../><g>...</g></switch>` fallback pattern.
- Old: the switch took the scene node of its first child that is neither
  a foreignObject nor unknown, then built every child into that node, so
  all the alternatives were drawn on top of each other, nested inside the
  first one (a rectangle holding a rectangle and an ellipse).
- New: the switch becomes a group with the switch's own settings around
  that first child only; the other alternatives are left out. A switch
  without such a child gives nothing, as before. The switch holding
  Gravit's editing data (the graphic source of a re-imported Gravit SVG)
  works as before.
- Test: src/io/import/svg/svg-parser.test.ts, "builds only the first
  child of a switch that isn't a foreignObject (BUG-073)" (fails with
  the old switch: the circle is imported too).
- Parity exceptions: io-import-svg/anchors-svg, structure-svg and
  structure-svg-into-group, and import-export/import/drop/svg-structure.svg
  and its .doc. Checked against the old app: anchors.svg and structure.svg
  with the switch replaced by a `<g>` holding only the chosen child give
  exactly the `.fixed` output of io-import-svg, apart from the random ids;
  the other `.fixed` files differ from the old output only in that group.
  The roundtrip-*-preserved scenarios (Gravit's own switch) are unchanged.
  import-export/import/open/svg-structure.svg and its render (`.fixed`
  recorded on CI, with BUG-075) differ the same way. Pending:
  import-export/import/place/svg-structure.svg.

## BUG-074 Text children take the position and style of another child

Old code: chunk.vendor.js module 1391, svg.Element.text, line 247583
onwards.

- Reproduce: import an SVG with a `<text>` that mixes its children, for
  example `<text x="10" y="20">A<tref/><tspan x="50" y="60"
  fill="#f00">B</tspan></text>`, or a `<textPath>` followed by a tspan.
- Old: every tspan (and every text node) became one Gravit text, but the
  texts then took the settings (position, fill, stroke) of the text
  element's child at the same index. A tref or an `<a>` skipped as a text
  still counted, so the following texts got the settings of the wrong
  child (B above got the tref's: black and wrongly placed). A textPath was
  spliced out of the children and its spans appended at the end, so the
  child right after it was skipped and the path's spans got a second
  text.
- New: each text keeps the tspan it came from and gets its settings; the
  children list is left alone, so a textPath's spans give one text each
  and the children after it are imported.
- Test: src/io/import/svg/svg-text-import.test.ts, "BUG-074: text
  children with mixed content" (both tests fail with the old pairing).
- Parity exceptions: none. No recorded scenario mixes tspans with a tref,
  an `<a>` or a textPath followed by more children: io-import-svg
  text-layout-svg and use-text-svg give the same output as before.

## BUG-075 class on `<use>` doesn't style the instance

Old code: chunk.vendor.js module 1391, svg.Element.use, line 248111
onwards.

- Reproduce: import an SVG that styles a `<use>` by class, as icon
  sprites do, for example `<style>.red { fill: #d22 }</style>`,
  `<rect id="tile" .../>` and `<use href="#tile" class="red"/>`.
- Old: the use builds a fresh copy of the referenced element, which picks
  its CSS rules from its own classes. The use's class was copied onto the
  copy only as an attribute afterwards, so the rules for the use's
  classes never applied and the tile stayed black.
- New: the rules of the use's classes (`.name` and `use.name`) style the
  copy for every property the copy doesn't set itself, the way the
  instance inherits from the use in a browser. The copy's own fill or
  style still wins, and the use's style and presentation attributes work
  as before.
- Test: src/io/import/svg/svg-parser.test.ts, "styles a use's instance by
  the use's class where it sets nothing itself (BUG-075)" (fails with the
  old use: black fill, no stroke).
- Parity exceptions: io-import-svg/structure-svg and
  structure-svg-into-group, and import-export/import/drop/svg-structure.svg
  and its .doc. The `.fixed` files differ from the BUG-073 ones only in
  the fill of the tile used with `class="red"` (#d22 instead of black).
  Checked against the old app: structure.svg with that class replaced by
  `fill="#d22"` on the use (and the switch replaced as for BUG-073) gives
  exactly the new node, apart from the random ids and the class kept in
  `@svgattrs`. io-import-svg/use-symbol-svg is unchanged: its use with
  `class="blue"` points at a group that sets its own fill.
  import-export/import/open/svg-structure.svg and its render share their
  `.fixed` files with BUG-073. Pending:
  import-export/import/place/svg-structure.svg.

## BUG-076 `<use>` of a `<text>` fails the import

Old code: chunk.vendor.js module 1391, svg.Element.use, line 248111
onwards.

- Reproduce: import an SVG that reuses a text, for example
  `<defs><text id="t">Referenced text</text></defs>` and
  `<use xlink:href="#t" x="10" y="50"/>`.
- Old: a `<text>` builds into a list of Gravit texts (one per tspan), and
  the use treated that list as one node: `getTransform` on the list threw
  a TypeError and the whole import failed with nothing imported.
- New: the use places every text of the list with its transform, x and
  y, the same way it places a single node.
- Test: src/io/import/svg/svg-text-import.test.ts, "BUG-076: a <use> of a
  <text>" (fails with the old use: TypeError node.getTransform is not a
  function); the used text ends up where the same text written in place
  would.
- Parity exceptions: io-import-svg/use-text-svg. The old app recorded the
  TypeError and no node; the `.fixed` file has the text. Checked against
  the old app: the fixture with the use replaced by the text itself at
  x 10, y 50 gives the same node, apart from the random ids and the name
  "t" the referenced element's id gives it (as for every used element).

## BUG-077 feColorMatrix fails the whole import

Old code: chunk.vendor.js module 1391, svg.Element.feColorMatrix (line
248535 onwards) and its call at 248669.

- Reproduce: import an SVG with a filter that contains a
  `<feColorMatrix>` (grayscale and hue filters are common), for example
  `<filter id="cm"><feColorMatrix type="saturate" values="0"/></filter>`
  on a rect.
- Old: canvg recolored canvas pixels in feColorMatrix. The importer
  handed it the scene context instead of a canvas, so it threw
  "getImageData is not a function" and the whole import failed with
  nothing imported.
- New: feColorMatrix does nothing as a scene filter, like feMorphology
  and feComposite; the element imports with the filter's other
  primitives.
- Test: src/io/import/svg/svg-parser.test.ts, "imports an element whose
  filter has a feColorMatrix (BUG-077)" (fails with the old TypeError).
- Parity exceptions: io-import-svg/color-matrix-svg and
  clip-mask-filter-svg. The old app recorded the TypeError and no node.
  Checked against the old app: the same fixtures with the feColorMatrix
  elements removed give exactly the `.fixed` output, apart from the
  random ids. import-export/import/open/svg-clip-mask-filter.svg, its
  render and its .state (`.fixed` recorded on CI) have the finished
  import where the old app showed "Loading has failed".

## BUG-078 Line and polyline bounds move the bottom edge to x

Old code: chunk.vendor.js module 1391, svg.Rect expand, lines
245500-245505.

- Reproduce: import an SVG with a gradient or pattern in
  objectBoundingBox units (the default) on a line, polyline or polygon,
  for example `<polyline points="120,100 160,140 200,100"
  fill="url(#g)"/>` with a diagonal linear gradient.
- Old: the box these elements remember for objectBoundingBox units took
  the x of a point below its bottom edge as the new bottom, so the box
  came out with the wrong height (often negative) and the gradient got the
  wrong angle and length.
- New: the bottom edge takes the point's y.
- Test: src/io/import/svg/svg-values.test.ts, "moves the bottom edge to
  the y of a lower point (BUG-078)" (fails with the old expand: height -8
  instead of 30).
- Parity exceptions: io-import-svg/gradients-svg. The `.fixed` file
  differs from the old output only in the angle of the diagonal gradient
  on the polyline (-0.4636 instead of -0.6435 rad). Checked against the
  old app: with the polyline replaced by a rect of the same box (120, 100,
  80 x 40), the old app gives exactly the new angle. No other io-import-svg
  scenario changes.

## BUG-079 em and ex lengths fail the import

Old code: chunk.vendor.js module 1391, svg.Property getEM (line 245360).

- Reproduce: import an SVG with an em or ex length anywhere, for example
  `<rect x="1em" .../>` or the common `<text dy="0.35em">`.
- Old: canvg resolved em against the font of its canvas context, but the
  importer never sets one, so every em or ex length threw a TypeError and
  the whole import failed with nothing imported.
- New: em is the computed font size of the element the length is
  declared on (for font-size itself, of its parent), 16px when no
  font size is set, the browser default the importer also uses for texts;
  ex is half an em, as in canvg. Lengths in CSS rules, which elements
  share, resolve against 16px.
- Test: src/io/import/svg/svg-parser.test.ts, "resolves em and ex lengths
  against the element's font size (BUG-079)" (fails with the old
  TypeError). src/io/import/svg/svg-values.test.ts keeps the recorded old
  lengths and now expects 16 and 8 for "1em" and "1ex" where the old ones
  threw.
- Parity exceptions: io-import-svg/units-em-svg. The old app recorded the
  TypeError and no node. Checked against the old app: the fixture with
  `x="1em"` replaced by `x="16"` gives exactly the `.fixed` output, apart
  from the random ids.

## BUG-080 matrix() and skew in a transform list apply on the wrong side

Old code: chunk.vendor.js module 1391, svg.Transform Type.matrix (line
245652), which SkewBase reuses for skewX and skewY.

- Reproduce: import an SVG whose transform lists combine matrix() or a
  skew with other functions, or whose matrix() sits inside a transformed
  group, for example `<rect transform="scale(2) matrix(1 0 0 1 10 0)"/>`.
- Old: translate, rotate and scale multiplied onto the current transform
  with `preMultiplied`, matrix() and the skews with `multiplied`, so they
  applied in the opposite order to the rest of the list and to the
  parents' transforms. The rect above moved by 10 instead of 20.
- New: matrix() and the skews multiply on the same side as the other
  functions, which gives SVG's order.
- Test: src/io/import/svg/svg-values.test.ts, "applies matrix() on the
  same side as translate() (BUG-080)" and "applies matrix() and skews in
  list order, the last one first (BUG-080)" (both fail with the old
  side). The recorded old transforms stay pinned for the lists without
  matrix() or a skew.
- Parity exceptions: io-import-svg/transforms-svg. Only the two rects
  with `scale(2) matrix(...)` and `rotate(30) matrix(...) translate(...)`
  change. Checked in Chromium: for every rect of the fixture the `.fixed`
  transform equals the browser's getCTM() combined with the rect's box;
  the old output differed there for exactly those two. Lists where
  matrix() or the skew stands alone under a uniform scale (structure.svg,
  the roundtrip fixtures) give the same output as before.

## BUG-081 CSS rules and ids named like Object.prototype members fail the import

Old code: chunk.vendor.js module 1391, the parser's Styles (line
248074), Definitions (245913) and References (245340).

- Reproduce: import an SVG with a CSS rule whose selector is
  `__proto__` or `constructor`, or an element with `id="constructor"`, or
  a `<use xlink:href="#toString"/>`.
- Old: the CSS rules, the elements by id and the text references were
  plain objects. A `__proto__ { fill: red }` rule wrote its declarations
  onto Object.prototype, so every element without its own fill turned red
  and every plain object in the page had a `fill` for the rest of the
  session; a `constructor` rule wrote onto the Object function. A use of
  `#toString` or `#constructor` found a built-in function instead of an
  element and the import failed with a TypeError.
- New: the three tables have no prototype, so such names are ordinary
  keys: the rules only match elements of that name (none), the element
  with id "constructor" is found by its id, and an unknown id gives
  nothing.
- Test: src/io/import/svg/svg-parser.test.ts, "BUG-081: CSS selectors and
  ids named like Object.prototype members" (the three tests fail with the
  old tables).
- Parity exceptions: io-import-svg/proto-id-constructor-svg,
  proto-use-tostring-svg, prototype/style-proto-svg and
  prototype/style-constructor-svg. Checked against the old app with the
  names changed to harmless ones (the id to "ctor2", the href to
  "#nothing", the `__proto__` selector to `zzz`): it gives exactly the
  `.fixed` nodes, apart from the random ids and the use's name, which is
  the referenced id. The `.fixed` files of the prototype scenarios record
  that nothing leaked onto Object.prototype or the Object function.

## BUG-082 The image size listener of an imported image is never removed

Old code: chunk.vendor.js module 1391, svg.Element.image, lines
247930-247945 (`i.image.removeEventListener(x.StatusEvent, this)`).

- Reproduce: import an SVG with an `<image>` (for example
  `<image x="10" y="20" width="100" height="50" href="a.png"/>`), let it
  load, then load another picture into the same image node (Inspector >
  Replace Image, or setting its url).
- Old: the importer sizes the image to the element's width and height
  with a status listener once it has loaded, then tried to remove the
  listener with `this` instead of the listener function, which removed
  nothing. Every later load ran it again and multiplied the transform
  once more: in the old app a 10 x 10 picture fitted to 100 x 50 had
  `trf` [10, 0, 0, 5, 10, 20]; after loading a 40 x 20 picture into it,
  [25, 0, 0, 12.5, 110, 120] (reproduced in the old app).
- New: the listener comes off after the first Loaded or Error, so later
  loads leave the transform to whoever loads them (the same new app run
  keeps [10, 0, 0, 5, 10, 20]).
- Test: src/io/import/svg/svg-parser.test.ts, "sizes the image once it
  has loaded and then stops listening (BUG-082)" (fails with the old
  listener with exactly the old app's numbers).
- Parity exceptions: none. The recorded scenarios load each image once:
  io-import-svg/images-svg-placed and the other image, marker and pattern
  scenarios give the same output as before.

## BUG-083 Pasting an SVG file does nothing

Old code: designer.browser.dev.js module 1313, the document paste event
(lines 101900-101910).

- Reproduce: copy an .svg file in the file manager and paste it into the
  canvas (Ctrl+V / Cmd+V) in a Chromium browser.
- Old: the paste handler took file contents with getAsFile only for PNG,
  JPEG, GIF and PDF items; for every other type it asked getData, which
  gives an empty string for a file item. The image/svg+xml file was
  dropped and nothing was pasted.
- New: an image/svg+xml file item is read with getAsFile and placed like
  a pasted PNG; SVG text on the clipboard (a string item) goes through
  getData as before.
- Test: src/app/clipboard/clipboard-bridge.test.ts, "pastes a copied SVG
  file (BUG-083)" (fails with the old handler: the paste data is empty).
- Parity exceptions: none enabled. Pending, not enabled for the new app
  yet: import-export/clipboard/paste-event-svg-file (the old app records
  a timeout and an unchanged page).

## BUG-084 Placing or dropping a .svgz does nothing

Old code: designer.browser.dev.js module 163 (line 7855, the place
handler ignoring the import error) and chunk.vendor.js module 1390
(GSVGImport, line 244963, reading a Blob as text).

- Reproduce: File > Place Image (or drop onto the canvas) a gzipped SVG
  (.svgz).
- Old: the importer read every Blob as text, so the gzip check, which
  only runs on bytes, never saw the gzip header; the text failed to parse
  as XML and the import ended with an error, which the place handler
  ignored. Nothing was placed and nothing was said. Opening a .svgz worked,
  because that path hands the importer bytes.
- New: a Blob is read as bytes first; gzipped data is unpacked, anything
  else is read as text as before. When a placed SVG still fails, the place
  handler shows the error message (or "This file format is not
  supported!" for an error without one).
- Test: src/io/import/svg/svg-import.test.ts, "unpacks a gzipped Blob
  (.svgz) before parsing it" (fails with the old reader) and "still reads
  a plain Blob as text". The message in src/app/document/place-import.ts
  has no unit test (the place path needs the whole document host).
- Parity exceptions: none enabled. Pending, not enabled for the new app
  yet: import-export/import/place/svg-shapes.svgz.

## BUG-085 Texts colored by their font color export as `fill:[Object GRGBColor]`

Old code: chunk.vendor.js module 1467, the SVG text word's renderSVG
(line 257703), and the list markers of the SVG text renderer.

- Reproduce: make a text with the text tool (it is colored by its font
  color, not by a fill layer), or open any document with such texts, and
  export it as SVG (File > Export, or Print, which goes through SVG).
- Old: the font color reached the SVG writer as a color object, which
  was written as is: `fill:[Object GRGBColor]` on every `<text>` and
  `fill="[Object GRGBColor]"` on list bullets and numbers. Browsers ignore
  that value, so the texts and markers showed black.
- New: the color is written as the canvas writes it, an uppercase hex
  color (`fill:#C81E1E`), for the words and for list markers. Texts
  colored by a fill layer are unchanged.
- Test: src/io/export/svg/svg-export-font-color.test.ts, "BUG-085: texts
  colored by their font color" (fails with the old writer: the SVG
  contains `[Object`). List markers are covered by the
  io-export-svg/corpus/text-lists parity scenario.
- Parity exceptions: io-export-svg/corpus/text-layout, text-runs,
  text-character-styles, text-lists, text-on-path, symbols, pages-master,
  pages-master-odd-even and transforms, and io-export-svg/extra/
  symbol-instance. Checked by replacing every `fill:#XXXXXX` /
  `fill="#XXXXXX"` and every `[Object GRGBColor]` fill with the same
  placeholder: each `.fixed` file then equals the old output exactly, and
  none contains `[Object GRGBColor]` any more.

## BUG-086 A broken image makes the SVG export never finish

Old code: chunk.vendor.js module 1456, GSVGPaintCanvas.strokeLine
(lines 256488-256493, the undeclared `dashed`), and designer.browser.dev.js
module 1253, GExporter.exportExportable (the SVG branch drops the error).

- Reproduce: export (SVG, or Print, which goes through SVG) a page with an
  image whose source fails to load. The image paints its error cross with
  strokeLine.
- Old: the SVG canvas's strokeLine read a `dashed` it never declared (its
  signature lacks the base class's parameter), so it threw a
  ReferenceError. The error escaped GSVGExport.export, the callback never
  ran, nothing was written and the export waited. An SVG export error that
  did reach the exporter's callback was dropped as well.
- New: strokeLine draws the line (dashed when the caller asks for it,
  through the base class's parameter). An error while painting an SVG
  export reaches the export's callback, and the exporter reports an SVG
  error to the dialog's messenger the way it reports a PDF error.
- Test: src/io/export/svg/svg-export-errors.test.ts, "exports a broken
  image with its error cross" and "calls back with the error when painting
  a node throws", and src/io/export/exporter.test.ts, "reports an SVG
  export error to the messenger (BUG-086)" (all fail with the old code).
- Parity exceptions: io-export-svg/extra/image-broken (the old app
  recorded `called: false` and the ReferenceError; the `.fixed` file has
  the exported SVG with the gray box and the error cross) and
  io-export-svg/corpus/text-scripts, where the old app's export threw
  (TypeError reading getMatrix of null, an engine bug of its own) out of
  the exporter, recorded as `called: false`; the `.fixed` file has the same
  error, now delivered through the callback (`called: true`).

## BUG-087 Concurrent raster drops the last pixels of PDF images

Old code: chunk.vendor.js module 1113, Raster.concurrencyRaster (lines
239343-239349).

- Reproduce: export to PDF an element the PDF exporter rasterizes
  (shadows, blurs, WebGL effects, textures) whose bitmap is larger than
  100 x 100, in a browser with more than one CPU core (the export splits
  the pixels over workers).
- Old: the pixels were split into one slice per worker, each a multiple
  of 4 pixels. The last worker's range included the leftover pixels, but
  only `pixels.slice(start, end)` was copied into its buffer before `end`
  grew, so the leftovers reached the worker as 0: black with alpha 0. An
  opaque image then got a soft mask and its last pixels were transparent
  (in the bottom right corner of the rasterized element, visible on a
  colored background).
- New: the last slice copies the leftover pixels too.
- Test: src/workers/workers.test.ts, "splits into slices of 4 pixels per
  worker and joins the answers in order" and "rasters the last pixels of
  an opaque 101x101 image on 4 workers (BUG-087)"; and
  src/io/export/pdf/pdf-writer.recorded.test.ts, "writes image XObjects:
  rgb-workers", which now expects the images (pixels and masks) that
  rastering without workers gives. All three fail with the old copy.
- Parity exceptions: io-export-pdf/export/effects-150dpi and
  sharp-shadows-150dpi, io-export-pdf/corpus/effects-color,
  effects-shadows, effects-webgl-2, effects-webgl-3, effects-webgl-4 and
  fills-textures, and import-export/export/pdf/effects-150dpi and its
  render. Checked by running the same scenarios on a build with only this
  fix reverted: all of them match the old recordings again, so the
  `.fixed` files differ only by this fix. The render's diff against the
  old one is a short run of pixels at the bottom edge of one rasterized
  element. These outputs depend on the worker count
  (navigator.hardwareConcurrency); the `.fixed` files were made on the
  same machine as the old recordings.

## BUG-088 Cancelling a PDF export during rasterization never calls back

Old code: chunk.vendor.js module 1406, GPDFExport.export, the
`if (E.isAbort()) return` in the raster loop (around 251600-251610), and
the document promise that abort rejects (module 1428).

- Reproduce: export to PDF a page with elements the exporter rasterizes
  (shadows, blurs, gradients it can't write natively) and press Cancel in
  the export dialog while they are rasterized.
- Old: after the abort the raster loop returned without ending its job or
  finishing the page, so the export never reached its end: the callback
  was never called and the dialog's close never ran. An abort between
  pages went on to the end and called back with an undefined error and no
  bytes (taken as "aborted"), so whether the dialog closed depended on
  when Cancel was pressed. The abort also rejected the document promise
  before anything listened to it, an unhandled rejection.
- New: an abort in the raster loop ends the job and goes on to the end of
  the export like an abort between pages: the callback runs once with an
  undefined error and no bytes, and no further node or page is exported.
  The document marks its promise's rejection as expected, so the abort is
  no longer reported as unhandled; the export still sees it when it
  writes.
- Test: src/io/export/pdf/pdf-export.test.ts, "calls back once without
  bytes after an abort while nodes are rasterized (BUG-088)" (fails with
  the old loop: no callback; and with the old document alone: an
  unhandled rejection).
- Parity exceptions: none. No recorded scenario cancels an export.

## BUG-089 PDF bleed box is written as x y width height

Old code: chunk.vendor.js module 1440 (the PDF page box, lines
253481-253509) and GPDFExport.export's page setup (setBleedBox, line
251555).

- Reproduce: give a page a bleed (Page settings, Bleed 12) and export it
  as PDF; look at the page's /BleedBox.
- Old: every page box was written as `[top left width height]`, where PDF
  expects the lower left and upper right corners `[llx lly urx ury]`. The
  media box starts at 0 0 and came out right. The exporter set the page
  without its bleed as the bleed box, so a 320 x 200 page with bleed 12
  (media box [0 0 344 224]) got `/BleedBox [12 12 320 200]`, which
  readers take as a box from 12,12 to 320,200, and no trim box.
- New: page boxes are written as `[llx lly urx ury]`. The bleed box is
  the whole media box (the page area includes the bleed) and the trim box
  is the page inside it: `/BleedBox [0 0 344 224]`,
  `/TrimBox [12 12 332 212]`.
- Test: src/io/export/pdf/pdf-export.recorded.test.ts, "shapes-bleed"
  (the recorded file with the new boxes; the rest equal) and
  src/io/export/pdf/pdf-writer.recorded.test.ts, "formats numbers,
  strings, colors, graphics states and line styles" (a box at 5 7 sized
  100 x 50 is `[5 7 105 57]`, the old one `[7 5 100 50]`). Both fail with
  the old box.
- Parity exceptions: io-export-pdf/export/bleed, io-export-pdf/corpus/
  pages-settings and import-export/export/pdf/bleed. Checked for both
  bleed PDFs: with the /BleedBox and /TrimBox entries and the
  cross-reference offsets taken out, the `.fixed` file equals the old one
  byte for byte. pages-settings is recorded as a hash only; it is the
  corpus page with a bleed. import-export/export/pdf/bleed.render is
  unchanged (the boxes don't change what is drawn).

## BUG-090 ToUnicode of astral characters is not valid hex

Old code: chunk.vendor.js module 1431, the CID font's `_updateUnicode`
(lines 252964-252968).

- Reproduce: export to PDF a text with characters above U+FFFF (emoji,
  mathematical letters, enclosed alphanumerics like U+1F100) in an
  embedded CID font, then copy the text out of the PDF.
- Old: the ToUnicode CMap writes such a code point as a UTF-16 surrogate
  pair, but the lead surrogate was not rounded down, so U+1F100 came out
  as `[<d83c.4dd00>]`. That isn't hex, and readers copied nothing or
  garbage for those glyphs.
- New: the lead surrogate is rounded down: `[<d83cdd00>]`. The other
  quirks of the PDF writer (/Length1, the compress and version options)
  stay as they were.
- Test: src/io/export/pdf/pdf-writer.recorded.test.ts, "embeds fonts like
  the old classes: cid-cff": the ToUnicode map is the recorded one with
  each fraction removed (`<0025><0025>[<d83cdd00>]`), and the rest of the
  document is the recorded one apart from the cross-reference offsets
  (fails with the old map).
- Parity exceptions: none. No recorded scenario exports a character above
  U+FFFF (the PDF parity runs with the fix give the old outputs).

## BUG-091 Export file names keep HTML escaping

Old code: designer.browser.dev.js module 1253, GExporter (the file name
from the layer name), with the layer name filter of GBlock
(chunk.vendor.js), which escapes "<" and ">" when a name is set.

- Reproduce: name a layer `a<b>` and export it (Export panel, Make
  Exportable, or the export dialog) as PNG.
- Old: names are stored with "<" and ">" escaped as `&lt;` and `&gt;`
  (against markup in labels), and the exporter put the stored name into
  the file name as is: `a&lt;b&gt;.png`.
- New: the file name is built from the name as typed; "<" and ">" then
  become "_" like the other characters a file name can't hold
  (`a_b_.png`). The stored name and the labels are unchanged.
- Test: src/io/export/exporter.test.ts, "matches
  import-export/meta/exportables-assets", which now compares with the
  scenario's `.fixed` recording and checks the name `a_b__c_d_e_f_g_h.png`
  (fails with the old names).
- Parity exceptions: import-export/meta/exportables-assets. The `.fixed`
  file differs from the old recording only in that file name, in the item
  list and in the list of names with duplicates.

## BUG-092 A hidden page blocks every export and Save As

Old code: designer.browser.dev.js module 163,
GDocument.hasPagesWithInfiniteEmptyCanvas (lines 8321-8325).

- Reproduce: in a document with several pages, hide one page (the eye in
  the Pages panel), then use File > Export (Advanced Export or a quick
  export) or Save As.
- Old: the check for an empty infinite canvas asked each page for its
  visible geometry box, which a hidden page never has, so any hidden page
  counted as an empty infinite canvas: "Saving and exporting designs with
  an empty infinite canvas is not allowed." and nothing was exported or
  saved.
- New: the check asks for the box including hidden content, so only an
  unbounded page (w = h = 0) without content is refused, visible or not.
- Test: src/io/gvdesign/save-checks.test.ts, "does not refuse a hidden
  page, but a hidden empty infinite one (BUG-092)" (fails with the old
  check).
- Parity exceptions: import-export/ui/hidden-page-blocks-export. The old
  app shows the refusal for Advanced Export and for the PNG quick export;
  the `.fixed` file has the save prompt and then the export dialog for
  Advanced Export, and no dialog for the quick export. The scenario's
  driver closes the export dialog when it opens instead of the refusal;
  the old app's run takes the same path as before and still matches its
  recording. import-export/ui/empty-infinite-canvas (a visible empty
  infinite page) is unchanged.

## BUG-093 A multi-file export silently drops a file whose final name is taken

Old code: designer.browser.dev.js module 1253, GExporter.exportToDirectory
(lines 80664-80725).

- Reproduce: export several items into a folder or ZIP (Export panel or
  the export dialog with several exportables) whose names are `a(2)`,
  `a` and `a`.
- Old: the "(n)" numbering only counted the names handed out so far, by
  name and format, so the three items got `a(2).png`, `a.png` and
  `a(2).png`. The ZIP refused the second `a(2).png` ("Entry filename
  already exists."), and the exporter swallowed that and counted the file
  as written: the ZIP silently lacked it. The count was also shared by all
  folders, so `Icons/A` and then `A` gave `A(2).png` at the top level.
- New: each directory keeps the file names it has handed out (ignoring
  case), and a name that is taken there gets "(n)" with the first n that
  is free: `a(2).png`, `a.png`, `a(3).png`; `Icons/A.png` and `A.png`.
- Test: src/io/export/exporter.test.ts, "numbers a file on until its final
  name is free (BUG-093)", "makes subdirectories for "/" (reused
  case-insensitively) and numbers names per directory (BUG-093)" and
  "writes several items into a ZIP when the storage can't choose a
  directory" (all fail with the old numbering).
- Parity exceptions: none. The enabled ZIP and folder exports
  (import-export/ui/dialog-assets-zip and the export panel scenarios)
  have no repeated names and give the same output;
  import-export/meta/export-names records the single-name helper, which
  is unchanged.

## BUG-094 A directory or ZIP export never finishes when an item has no name

Old code: designer.browser.dev.js module 1253, GExporter.exportToDirectory
(lines 80664-80725).

- Reproduce: export several items into a folder or ZIP where one item's
  name is empty after cleaning, for example a layer named with spaces
  only.
- Old: the item was skipped without being counted, so the count of
  written files never reached the number of items: onDone never ran, the
  ZIP was never saved and the export dialog waited.
- New: such an item is exported under its element's type name (as an
  unnamed layer is), numbered like any other name, so every item is
  written and the export finishes.
- Test: src/io/export/exporter.test.ts, "exports an item without a name
  under its type name and finishes (BUG-094)" (fails with the old loop:
  onDone never runs and the file is missing).
- Parity exceptions: none. No recorded scenario exports an item without a
  name.

## BUG-095 An export right after opening clips auto-sized text to the default 142x27 box

Old code: designer.browser.dev.js module 1253, GExporter.exportExportable
(around line 80606).

- Reproduce: open a document with auto-sized texts in a font that still
  has to load (a library font), and export it at once (or export a page
  right after inserting a text in a new font).
- Old: an auto-sized text gets its size when its font arrives; until then
  it keeps the default 142 x 27.2 box. The export painted whatever box the
  text had at that moment, so a text exported before its font arrived came
  out clipped ("Gravit Ex" for "Gravit Export").
- New: when the document's font manager still has fonts pending, the
  export waits until none is (or 10 seconds at most, for a font that never
  answers), then exports a tick later so the texts are laid out with the
  arrived fonts.
- Test: src/io/export/exporter.test.ts, "waits for the document's
  pending fonts before it exports" (fails with the old exporter: it
  exports while the font is pending).
- Parity exceptions: none. The import-export scenarios wait for fonts in
  the page before they export (page-lib.ts), so they never hit the race.

## BUG-096 Loading the local fonts twice in a row loses the second load's answer

Old code: designer.browser.dev.js module 163's local fonts provider,
_createLocalFontList (around line 77679).

- Reproduce: with no local fonts listed (the Local Font Access API is
  missing or refuses, which it does without a user gesture), import an
  SVG whose texts use several families that need a font search, for
  example parity/fixtures/import/svg/font-fallback.svg.
- Old: when the list came back, the provider handed it to each waiting
  load and only then reset its state, and after that set the waiting
  list to a new empty one. A load started from one of those answers
  began a new list request, and the reset threw its callback away, so
  that load never answered. The font search behind it waited forever
  and the import stayed Loading. The old app rarely got here, because
  it answered every family of an import with the first family's search
  (BUG-072); since that fix each family gets its own search.
- New: the provider resets its state before it hands the list out, so a
  load started from an answer waits for its own list.
- Test: src/app/fonts/providers.test.ts, "answers a load started from
  the answer of another one (BUG-096)" (fails with the old code: the
  second load never answers).
- Parity exceptions: none. The import-export open scenarios of
  font-fallback.svg, which reach it, are pending under BUG-072.

## BUG-131 Disable notifications + Save Changes leaves the settings dialog open

Old code: designer.browser.dev.js module 1275, GSettingsDialog (Save,
lines 94455-94458, and _saveNotificationSetting, lines 94460-94467).

- Reproduce: Edit > Settings..., switch "Disable notifications", press
  Save Changes.
- Old: the switch was a setting of the cloud account. Save wrote the
  local settings, then sent the change to the account service. The local
  server answers that request with its HTML page, the JSON parse failed,
  Save stopped with an error and the dialog stayed open. The switch went
  back to off the next time the dialog opened.
- New: "Disable notifications" is a local setting (notifications_disabled,
  default off). Save writes it after the other rows when it changed, and
  the dialog closes. The dialog starts from the stored value.
- Test: src/app/settings/settings.test.ts, "stores a switched
  notifications row locally and closes (BUG-131)" (fails with the old
  Save: it rejects with the JSON error and never calls done).
- Parity exceptions: platform/storage/settings-dialog-notifications. The
  `.fixed` file has the dialog closed and no page error, and
  notifications_disabled set to true in designer.settings.

## BUG-132 A stored swatch that doesn't read stops the app from starting

Old code: designer.browser.dev.js module 1491, GDesigner.start (the
global swatches, around line 122979).

- Reproduce: put an entry the pattern reader can't read into the
  "swatches" list in localStorage (for example `"L#{"`, or a pattern id
  the app doesn't know) and load the app.
- Old: reading the entry threw, start() rejected and the designer never
  became ready. The app stayed on its loading state until the site data
  was cleared.
- New: an entry that doesn't read is skipped with a warning in the
  console. The other swatches load and the app starts. The skipped entry
  is dropped the next time the global swatches are saved.
- Test: src/app/shell/designer.test.ts, "skips a stored swatch it can't
  read and keeps the others (BUG-132)" (fails with the old loop: start()
  rejects with "Unregistered Pattern Class.").
- Parity exceptions: none. No recorded scenario stores a bad swatch.

## BUG-133 Pasting a texture with nothing copied shows the arrowhead message

Old code: designer.browser.dev.js module 1150, the pattern chooser's
texture Paste button (lines 68890-68918, GCommonNames
"arrow-paste.alert").

- Reproduce: in a fill's chooser, pick Texture, copy something that is
  not a shape or group (or nothing), and click Paste.
- Old: the alert said "Select a shape, copy it to clipboard then paste it
  as arrow here.", the message of the border panel's arrowhead paste.
- New: the alert says "Select a shape, copy it to clipboard then paste it
  as texture here." The old string table has no such string and stays
  the old bundle's, so the message is English only. The arrowhead paste
  keeps its message.
- Test: src/app/color/color-chooser.test.ts, "paste without a shape on the
  clipboard alerts with the texture message (BUG-133)" (fails with the
  old code, which alerts the arrow text).
- Parity exceptions: none.

## BUG-134 Simplify Path ignores the typed tolerance

Old code: designer.browser.dev.js module 1318 (GSimplifyAction.execute,
lines 102679-102686 and 102704).

- Reproduce: select a path, Modify > Path > Simplify Path (Ctrl+Alt+S),
  type a value into the % field and click OK.
- Old: the field's change handler looked for the slider inside the
  field's own span and never found it, so the typed value never reached
  the slider. OK reads the slider, so the path was always simplified
  with 10 (or with whatever the slider was dragged to). Typing 0 did not
  give the invalid-value alert.
- New: a changed field sets the slider to the typed value, converted
  through the document's unit and rounded, as the old handler meant to.
  OK then uses it: 40 simplifies with 40, 0 gives "Entered invalid number
  for pixel tolerance." Values above 100 stop at 100, as when dragging
  the slider. Text that is not a length leaves the slider as it was.
- Test: src/app/actions/modify/simplify-action.test.ts, "simplifies with
  the tolerance typed into the field (BUG-134)" and "refuses a typed
  tolerance of 0 (BUG-134)" (both fail with the old dialog).
- Parity exceptions: editor-actions/path-dialogs/simplify-typed-0, which
  now has the alert and the document unchanged. simplify-typed-40 doesn't
  change: its path simplifies the same with tolerance 10, 40 or 60 (the
  recorded simplify-default and simplify-slider-60 are equal too).

## BUG-135 An invalid Expand/Shrink value shows the outline action's text

Old code: designer.browser.dev.js module 1185 (GOutlineAction.execute,
lines 76689-76691) and module 1317 (GOffsetAction._dialogAlertMessage,
lines 102591-102593).

- Reproduce: select a closed path, Modify > Path > Expand/Shrink, type
  0 or text and click OK.
- Old: the shared execute of Convert to Outline always alerted
  "Entered invalid number for outline value." Expand/Shrink defined its
  own text in _dialogAlertMessage, but nothing called it.
- New: the alert asks the action for its text, so Expand/Shrink says
  "Entered invalid number for offset value." Convert to Outline is
  unchanged.
- Test: src/app/actions/modify/path-actions.test.ts, "shows its own
  alert for an invalid offset (BUG-135)" (fails with the old alert).
- Parity exceptions: editor-actions/path-dialogs/offset-invalid. The
  alert's message in after.dialogs is the offset text.

## BUG-136 Ctrl+Shift+= doesn't zoom in

Old code: designer.browser.dev.js module 1491,
GDesigner.registerShortcut (lines 123232-123237).

- Reproduce: on a US keyboard press Ctrl+Shift+= (Cmd+Shift+= on a Mac),
  the "+" key the menu shows for View > Zoom In.
- Old: the shortcut [META, "+"] was bound as Mousetrap's "mod++", which
  on keydown only matches the "+" the numpad sends, and also as "mod+="
  for the key without shift. Ctrl+Shift+= matched neither, so nothing
  happened. Ctrl+= and Ctrl+numpad + zoomed in.
- New: [META, "+"] is also bound as "mod+shift+=", so Ctrl+Shift+= zooms
  in like Ctrl+=. The other bindings are unchanged.
- Test: src/app/shell/designer.test.ts, "binds [META, +] to the numpad +,
  mod+= and mod+shift+= (BUG-136)" (fails with the old bindings: no
  mod+shift+= combo).
- Parity exceptions: editor-actions/shortcuts/view-zoom, case
  zoom-in-plus. The `.fixed` file has that case zoomed in, the same as
  zoom-in-equal. The other cases are unchanged.

## BUG-137 Split Line throws on a line from a path without fill and border

Old code: designer.browser.dev.js module 1319 (GSplitLineAction.execute,
lines 102879-102893).

- Reproduce: draw an open path with three or more points, remove its
  fill and border, select a middle point with the Subselect tool and use
  Modify > Path > Break Curve.
- Old: a piece that is a single line and has no border got a black
  border only when the source had fill layers. Otherwise the code
  appended the source's first fill layer, which does not exist, and
  threw. The action stopped half way: the first piece was in the
  document, the source path not yet removed, and the transaction was
  committed like that.
- New: a line piece without a border always gets the black border, so
  the split finishes. Sources with fill layers give the same result as
  before.
- Test: src/app/actions/modify/path-actions.test.ts, "gives line pieces
  of a path without fill and border a black border (BUG-137)" (throws
  with the old code).
- Parity exceptions: none. editor-actions/exec/modify.split-line splits
  a path with fill and border and is unchanged.

## BUG-138 Edit > Deselect All selects the text of a focused field

Old code: designer.browser.dev.js module 1334 (GDeselectAllAction.execute,
line 104774).

- Reproduce: click into a text field (a layer name, a number box, a
  text in the inspector), select part of its text and use Edit >
  Deselect All (Shift+Ctrl+A).
- Old: with a text field focused, Deselect All ran
  document.execCommand("selectAll"), the same as Select All, so it
  selected all of the field's text.
- New: it collapses the field's text selection to a caret at the end of
  what was selected. Outside text fields it still clears the document's
  selection.
- Test: src/app/actions/edit/edit-actions.test.ts, "select and deselect
  the text of a focused field instead (BUG-138)" and "deselect the page
  selection in a focused contenteditable (BUG-138)" (both fail with the
  old execCommand).
- Parity exceptions: none. No scenario runs Deselect All in a text field.

## BUG-139 Cut names its undo step with an empty string

Old code: designer.browser.dev.js module 1331
(GCutCopyAction._deleteCutSelection, line 104441).

- Reproduce: select an element, Edit > Cut (Ctrl+X), then open the
  Edit menu.
- Old: the undo step's name was looked up with the key name as the
  class and no key, which found nothing, so the step was named "" and
  the menu said "Undo ". The string table has the text under
  GCutCopyAction.
- New: the step is named "Cut Selection" (Edit > Undo Cut Selection).
  Cutting a hovered fill, border or effect layer still names the step
  "Cut", as before.
- Test: src/app/actions/edit/cut-copy-action.test.ts, "names its undo
  step Cut Selection (BUG-139)" (fails with the old key).
- Parity exceptions: editor-actions/exec/edit.cut,
  editor-actions/exec/edit.cut--group-child and
  editor-actions/clipboard/keyboard (checks cut and cut-paste). The ""
  in their undo and redo lists is "Cut Selection".

## BUG-140 Copying a group together with its child pastes the child twice

Old code: designer.browser.dev.js module 1331
(GCutCopyAction._filterOutSelectionWithSameParent, lines 104308-104326).

- Reproduce: in the Layers panel, select a group and Ctrl+click one of
  its children, copy (Ctrl+C) and paste (Ctrl+V).
- Old: the filter meant to drop nodes whose ancestor is copied too, but
  its findParent predicate never returned true, so the topmost ancestor
  decided and nothing was dropped. The clipboard held the group and the
  child again next to it, and pasting gave an extra copy of the child.
- New: a node with a copied ancestor is left out, so the clipboard holds
  the group once with its children. Cut uses the same filter.
- Test: src/app/actions/edit/cut-copy-action.test.ts, "leaves out a
  selected child of a selected group (BUG-140)" (fails with the old
  predicate).
- Parity exceptions: editor-actions/clipboard/keyboard, check
  copy-group-child-and-parent. The internal and system clipboard data
  hold only the group, without the trailing copy of rectangle A.

## BUG-141 Turning fast view off ignores the page's clip setting

Old code: designer.browser.dev.js module 1603 (the fast view action's
execute, lines 154695-154697).

- Reproduce: on a fixed-size page, turn off Clip Content in the page's
  inspector, then turn View > Fast View on and off again.
- Old: turning fast view off read two clip names that GPageProperties
  never defined. Both were undefined, so a fixed-size page always went
  back to the clipped Output mode, and content outside the page stayed
  hidden until the view was repainted another way.
- New: it reads the page's clip setting like Outline view: Output for a
  fixed-size page that clips its content, Full when clipping is off.
  Infinite pages still go back to Full.
- Test: src/app/actions/view/view-actions.test.ts, "fast view follows
  the page clip setting on a fixed page, like outline view (BUG-141)"
  (fails with the old names).
- Parity exceptions: none. No scenario turns fast view off on a page
  with clipping off.

## BUG-142 The fallback file input keeps the multiple flag of its first use

Old code: designer.browser.dev.js module 1195, openPrompt (the file
input branch, line 77177).

- Reproduce: in a browser without the File System Access API (Firefox,
  Safari), use File > Place Image, then File > Open Local File... and try
  to choose several files. Or open first, then place an image.
- Old: the hidden file input was created on the first prompt, and its
  multiple flag was set only then. Later prompts changed the accept list
  but not the flag. After a single-file prompt every later prompt took
  one file, and after an Open every picker took several.
- New: each prompt sets the flag it asks for.
- Test: src/app/storage/file-system-access.test.ts, "creates the input
  once: multiple and accept follow each call (BUG-142)" (fails with the
  old prompt: multiple stays false).
- Parity exceptions: none. platform/files/input-fallback-open opens once
  and records the same attributes.

## BUG-143 After one cancelable import, every later overlay closes on a click

Old code: designer.browser.dev.js module 1503,
GWindow._setOverlayContent (lines 129276-129279).

- Reproduce: open or import something that shows the progress overlay
  with a cancel button (a cancelable load). After it finishes, save the
  document (or start any other load or save) and click the progress
  overlay.
- Old: the cancelable overlay added a click handler that closed the
  overlay and then tried to unbind itself. It passed the overlay element
  instead of the handler, so nothing was removed. The handler stayed on
  the window's reused overlay element, and every later overlay of that
  window closed on a click. The user could then edit while a save was
  still running.
- New: the handler belongs to the content it was added with. It is
  removed when the overlay gets new content or closes, so only a
  cancelable overlay closes on a click.
- Test: src/app/shell/window.test.ts, "keeps a later overlay open on a
  click after a cancelable one (BUG-143)" and "keeps a later overlay open
  after a cancelable one closed on a click (BUG-143)" (both fail with the
  old handler: the later overlay is removed on the click).
- Parity exceptions: none. No recorded scenario clicks a progress
  overlay.

## BUG-144 The low-memory warning counts only the last open document

Old code: designer.browser.dev.js module 85,
GContainer._estimatingMemoryUsage (lines 3367-3380), used by
verifyEnoughMemoryToSave.

- Reproduce: open several large documents and save one of them, in the
  desktop app or a browser that reports its heap limit.
- Old: the sum `e + (t && t.getStorageItem()) ? size : 0` parsed as a
  conditional on the sum, so the estimate was the last document's size
  instead of the total, and the "not enough memory" warning was missed.
  When an untitled document came after a saved one, the expression read
  the size of a missing item and threw. verifyEnoughMemoryToSave caught
  the error, logged it, and gave no warning.
- New: the estimate adds up the sizes of every open document, with 0 for
  one that has no file yet.
- Test: src/app/shell/container.test.ts, "adds up the sizes of every
  open document (BUG-144)" and "counts a document without an item as 0,
  also after a saved one (BUG-144)" (the old sum gives 200 for 100 + 200,
  and throws for the second).
- Parity exceptions: none. No recorded scenario runs out of memory.

## BUG-145 Save of a document with linked images does nothing

Old code: designer.browser.dev.js module 1511, GWarnLinkedImageDialog
(lines 130707-130819), opened by GSaveAction._save in module 447 (lines
19415-19419).

- Reproduce: in Chrome, Edge or the desktop app (where the local storage
  can save), open a .gvdesign that has a linked image and press File >
  Save.
- Old: the save action created the warning dialog and called open() at
  once. The dialog builds itself only after it has read the stored "never
  remind" choice (a promise), so open() found nothing, threw a TypeError
  and the save promise rejected unhandled. No dialog appeared and nothing
  was saved.
- New: open() before the dialog is built opens it as soon as it is
  built. Proceed saves and Cancel closes, as the dialog was meant to.
  With "never remind" stored the save runs at once, as before.
- Test: src/app/dialogs/warn-linked-image-dialog.test.ts, "opens the
  dialog once it is built when open() comes right after new (BUG-145)"
  and "agrees at once and open() does nothing when never-remind is stored
  (BUG-145)" (both fail with the old open(), which throws).
- Parity exceptions: none. corpus/edge/linked-file/resave saves with
  Download File, which doesn't ask.

## BUG-146 Element, font and file names are put into the UI as HTML

Old code: designer.browser.dev.js module 1238 (the unsupported-features
dialog, lines 78533 and 78553-78562), and module 1491,
GDesigner.canUnloadDocument (line 124502) with GSystemDialog's .html();
the font panel's previews of imported and local families (module 1118 and module 1199).

- Reproduce: export to SVG a page with an element named `<b>x</b>` in a
  file made elsewhere (or `Tom & Jerry`) that has a noise fill. Or close
  a modified document whose file name has `<`, `&` or `$&` in it.
- Old: the unsupported-features dialog put each element name into its
  list as markup, and the close prompt did the same with the document's
  title. Names typed in the app have "<" and ">" stored as `&lt;` and
  `&gt;`, which showed right. A name or file name from outside showed as
  markup: tags were rendered, an img with onerror ran its script, and
  `&` sequences turned into other characters. A `$&` in the title
  inserted "%title" (a replace pattern).
- New: both dialogs show the name as typed. Element names have their
  stored `&lt;` and `&gt;` turned back into "<" and ">", and then names
  and titles are escaped. The texts from the string tables stay HTML.
  The font panel puts the names of imported font families (from the font
  file) and of local families (from the system) into its previews as text;
  before, a family name with markup was shown as markup and could run
  script.
- Test: src/app/color/pattern-type-menu.test.ts, "shows element names as
  typed, not as markup (BUG-146)", and src/app/shell/designer.test.ts,
  "shows the document's title as typed, not as markup (BUG-146)" (both
  fail with the old code, which inserts the names as they are), and
  src/app/fonts/previews.test.ts, "puts an imported family's name in as
  text" and "puts a local family's name in as text" (both fail with the
  old code: the name is set as innerHTML).
- Parity exceptions: none enabled. ui/dialog/svg-unsupported-features
  names a plain "Rectangle" and is unaffected. Pending, not enabled for
  the new app yet: ui/dialog/close-modified-confirm (its title has no
  special characters, so it should match).

## BUG-147 Clip Selection and Create Nested Compound share Ctrl+Alt+M

Old code: designer.browser.dev.js module 809 (GClipAction.getShortcut)
and module 1316 (GCreateNestedCompoundAction.getShortcut).

- Reproduce: select two compound shapes, open the Modify menu (it shows
  Ctrl+Alt+M next to Create Nested Compound) and press Ctrl+Alt+M.
- Old: both actions bound Ctrl+Alt+M. Clip Selection always won, so the
  key clipped the shapes, while the menu, the Keyboard Shortcuts dialog
  and the action's info all promised Create Nested Compound.
- New: Create Nested Compound has no shortcut. It runs from the menu
  only, and Ctrl+Alt+M is Clip Selection's. Picking another key for it
  is left to a product decision.
- Test: src/app/actions/modify/path-actions.test.ts, "has no shortcut,
  so Ctrl+Alt+M stays Clip Selection's (BUG-147)" (fails with the old
  shortcut).
- Parity exceptions: editor-actions/registry/registered,
  editor-actions/main-menu/tree,
  editor-actions/exec/modify.createnestedcompound,
  editor-actions/shortcuts/modify (nested-compound-keys),
  editor-actions/dialogs/help.shortcuts and the Modify menu shots under
  ui/menu/empty and ui/menu/rect. The action's shortcut is null (empty
  in the menu tree, a hidden shortcut span in the menu DOM, no
  "Ctrl+Alt+M" in the shots), and the Keyboard Shortcuts dialog has no
  Create Nested Compound row. Ctrl+Alt+M still runs Clip Selection, so
  the nested-compound-keys result is the same. registry/registered and
  main-menu/tree also show removed features: their `.dropped.json` is the
  old output minus those only (checked by the DROP rules), the
  `.fixed.json` adds this fix. Pending, not enabled for the new app yet:
  ui/dialog/shortcuts (.dom, .dark, .light).

## BUG-148 Page Down / Page Up never change the page

Old code: designer.browser.dev.js module 1341
(GChangeActivePageAction.getAdditionalShortcuts).

- Reproduce: in a document with several pages, click the canvas and
  press Page Down or Page Up.
- Old: the extra shortcuts were a bare key instead of a list of keys.
  The shortcut binder turned that into an empty combo, which matches no
  key, so nothing happened. Ctrl+Alt+Down and Ctrl+Alt+Up worked.
- New: Page Down makes the next page active and Page Up the previous
  one, like Ctrl+Alt+Down and Ctrl+Alt+Up. The keys are bound like the
  other non-global shortcuts, so text fields and inline text editing
  still get them.
- Test: src/app/actions/modify/symbol-layer-actions.test.ts, "binds Page
  Down and Page Up as one-key shortcuts (BUG-148)" (fails with the old
  list).
- Parity exceptions: editor-actions/shortcuts/windows-pages, checks
  next-page-pagedown and previous-page-pageup. They now change the
  active page like next-page and previous-page do.

## BUG-149 Scrubbing a number box without decimals always steps up

Old code: designer.browser.dev.js module 1702, $.fn.gInputBox
mousemoveIncrement (lines 167517-167544).

- Reproduce: set the number of decimals to 0 in the settings (or use a
  document that shows none), then press on a number box in the inspector
  and drag down.
- Old: every move below one whole step was raised to +1, including the
  first move (no change) and every downward move, so dragging down
  increased the value.
- New: when scrubbing, no move leaves the value as it is, and a move under
  one whole step goes one whole step in its own direction. Arrow keys and
  the wheel step as before.
- Test: src/app/widgets/input-box.test.ts, "keeps the direction of a move
  without decimals (BUG-149)" (fails with the old code, which gives 11
  for a still or downward move from 10).
- Parity exceptions: none. ui/fields/scrubbing runs with one decimal (px
  default) and is unaffected.

## BUG-150 Advanced Export in a tall window pushes the settings off screen

Old code: designer.browser.light.css lines 15332-15334 and
designer.browser.dark.css line 15381, `.g-export-dialog >
.g-dialog-content { width: 120vh }`.

- Reproduce: in a window taller than wide (or less than 1.2 times as wide
  as tall, plus the dialog's padding), open File > Export > Advanced
  Export.
- Old: the dialog's content was always 120% of the window's height wide.
  In a 1600 x 2000 window that is 2400px, so the centered dialog spilled
  over both sides and the settings column on the left was off screen; only
  the preview was visible.
- New: the content is 120vh wide but never wider than the window less the
  dialog's 20px padding on each side, so the whole dialog stays in the
  window. Windows wide enough for 120vh look the same as before.
- Test: src/app/export/export-dialog-stylesheet.test.ts, "keeps the
  dialog inside a window taller than wide (light, BUG-150)" and "(dark,
  BUG-150)" (fail with the old stylesheets, whose width is 120vh).
- Parity exceptions: ui/dialog/export-canvas-tall-window.light (the
  dialog now spans the window's width with the settings column visible).
  ui/dialog/export-canvas-tall-window.dom doesn't change. The other export
  dialog scenarios run at 1600 x 1000, where 120vh (1200px) is narrower
  than the window, and are unaffected.

## BUG-151 A true blur, bend blur or adjust effect breaks the inspector

Old code: designer.browser.dev.js module 1262, the effect table (H, from
line 86738) and its lookup U (lines 86723-86728).

- Reproduce: open a file with a true blur, bend blur or adjust (dot screen,
  sepia and blur) effect, such as corpus effects-webgl-2 or -4, and select
  the element.
- Old: the effect table had no entry for these three effects, so building
  their effect row threw "Invalid effect/class". The rest of the Effects
  rows and the panels after Effects were not updated.
- New: the three effects have hidden entries in the table, like the legacy
  effects: their rows show the WebGL settings (true blur, bend blur) or the
  settings of each part (adjust), and the add panel still doesn't offer
  them.
- Test: src/app/inspector/effect-properties.test.ts, "finds an entry for
  the effects the old table missed (BUG-151)" and "hides the legacy effects
  from the add panel but keeps their forms" (both fail with the old table).
- Parity exceptions: none. No recorded scenario selects an element with
  one of these effects.

## BUG-152 Dragging an effect row and not dropping it on a row deletes the effect

Old code: designer.browser.dev.js module 1262, the effect row's drag
handlers (dragstart line 84561, drop 84615, dragend 84661-84690).

- Reproduce: in the Effects panel, start dragging an effect row and press
  Escape, let go between two rows, or let go on the canvas.
- Old: dragend removed the dragged effect (from every selected element)
  unless a drop on a row had happened first. The trash icon shown outside
  the panel was decoration only. Undo brought the effect back.
- New: the effect is removed only when it is let go outside the panel,
  where the trash icon shows, like fill and border rows. The last drag
  event before dragend, which Chrome sends at (0, 0), is ignored for that.
- Test: src/app/inspector/effect-properties-rows.test.ts, "keeps the effect
  when the drag ends without a drop inside the panel (BUG-152)" (fails with
  the old code) and "removes a row's effect from every element when let go
  outside the panel".
- Parity exceptions: none. No recorded scenario drags an effect row.

## BUG-153 Undo of a border colour change with the chooser open throws

Old code: designer.browser.dev.js module 1162, _updatePaintLayer (lines
74750-74803, `$element` at 74798).

- Reproduce: open a border's color chooser, change the color, and undo (or
  redo) while the chooser is open.
- Old: the panel tried to reopen the chooser through `$element`, a variable
  that doesn't exist, and threw a ReferenceError. The later border rows and
  the panels after Border were not updated, and the chooser stayed closed.
- New: the panel clicks the color preview of the undone border's row, at
  the gradient stop that was active, like the fill panel, so the chooser
  opens again.
- Test: src/app/inspector/border-properties.test.ts, "reopens the undone
  layer's chooser at its stop on undo and redo (BUG-153)" (fails with the
  old code).
- Parity exceptions: none. No recorded scenario undoes with a border
  chooser open.

## BUG-154 Add Border on an open path aligns it Inside

Old code: designer.browser.dev.js module 1162, the Add Border handler
(lines 74015-74042).

- Reproduce: draw a straight line or another open path and click Add
  Border in the Border panel.
- Old: the handler checked "is a shape" before "is an open path". Paths
  are shapes, so the open path branch never ran and the new border was
  aligned Inside. An open path has no inside, so the border was invisible,
  and the border settings show Inside as disabled for open paths.
- New: open paths get a centered border. Closed paths and other shapes
  still get Inside, texts Outside and arcs Center.
- Test: src/app/inspector/border-properties.test.ts, "centers the border of
  an open path and keeps a closed one inside (BUG-154)" (fails with the old
  code).
- Parity exceptions: none. The recorded scenarios add borders only to
  rectangles.

## BUG-155 Image palette (Color Thief) boxes are too small

Old code: designer.browser.dev.js module 1267, vboxFromPixels (lines
87984-87986).

- Reproduce: select an image and click the extract colors button in the
  Image panel. A single-colour image shows it best.
- Old: the bounding box of the sampled colours used "else if" for the
  maxima, so a sample that lowered a channel's minimum never raised its
  maximum. The first sample never counted as a maximum, and images whose
  samples got darker lost their bright end. A single-colour image of
  (200, 200, 200) gave (104, 104, 104), the centre of an empty box.
- New: each channel's minimum and maximum are checked on their own. The
  single-colour image gives (204, 204, 204), the centre of its 5-bit bin.
  The rest of the quantizer is unchanged.
- Test: src/app/inspector/color-thief.test.ts, "raises the maximum for a
  sample that also lowers the minimum (BUG-155)" (fails with the old box).
- Parity exceptions: none. ui/editor/image-colors is enabled, but in the
  recording the extract colors button is disabled and no palette opens, so
  nothing changes.

## BUG-156 The eye dropper stays active after a tool change

Old code: designer.browser.dev.js module 1698, $.fn.gEyeDropper
setActive (line 166421, the tool change handler at 166425-166430).

- Reproduce: click a fill's eye dropper, move over the canvas, then change
  the tool (a toolbar button or a shortcut), and click anywhere.
- Old: starting the dropper added a tool change listener that removed the
  loupe and itself. Ending tried to remove "the" listener, but a new
  function was made on every call, so nothing was removed. On a tool
  change the loupe disappeared but the dropper stayed active: its document
  listeners still ran, the button kept its active look, and the next mouse
  down anywhere applied the last sampled color.
- New: a tool change ends picking the way Escape does: no color is
  applied, the loupe and the document listeners are removed and the
  button is no longer active. Ending removes the tool change listener it
  added.
- Test: src/app/color/eye-dropper.test.ts, "ends picking without a color
  on a tool change (BUG-156)" (fails with the old code, which stays active
  and picks on the next mouse down).
- Parity exceptions: none. ui/color/eyedropper.dom changes no tool and is
  unaffected.

## BUG-157 The noise type select doesn't show the pattern's type

Old code: designer.browser.dev.js module 1150, the pattern chooser's
_updatePattern, noise branch (lines 70115-70127).

- Reproduce: select a shape whose fill is a noise pattern of type Black,
  White or Color (or pick a type, then select another shape with a
  different noise type), and open the fill's chooser.
- Old: the chooser looked for the type select in the texture editor,
  where it isn't, so the select kept its first option or the user's last
  pick, whatever type the pattern had.
- New: the select in the noise editor shows the pattern's type.
- Test: src/app/color/color-chooser.test.ts, "selects the noise type of
  the pattern in the type select (BUG-157)" (fails with the old code: the
  select's value stays empty and no option is marked selected).
- Parity exceptions: none. ui/color/fill-noise.light/.dark/.dom switch
  to a new noise fill, whose type (Original) is the first option, so the
  select shows the same as before.

## BUG-158 New Page with the pages section folded leaves the list hidden

Old code: designer.browser.dev.js module 1260, GOutlineSidebar.init, the
create-page button (lines 81903-81908).

- Reproduce: fold the Pages section with its arrow, then click the New
  Page button in its header.
- Old: the button inserted the page, marked the header open (arrow down)
  and then ran the accordion's init to show the list again. It passed the
  pages list, but the element after the header is the list's container,
  so init found nothing and the list stayed hidden under a header that
  looked open. A click on the arrow then "folded" a section that was
  already hidden, and a second click showed it.
- New: after the page is inserted the header is marked open and the
  pages list is shown with it.
- Test: src/app/sidebars/outline-sidebar.test.ts, "unfolds the pages list
  when a page is added with the section folded (BUG-158)" (fails with the
  old button: the container stays `display: none`).
- Parity exceptions: none.

## BUG-159 Dragging several layer rows leaves another layer's name on the row

Old code: designer.browser.dev.js module 1706, the row's dragstart
handler (lines 168171-168200); module 1717 does it right for pages.

- Reproduce: select two or more layers and start dragging the row of one
  that isn't the last of them in the selection.
- Old: while the drag starts, the row shows the names of all dragged
  layers joined with ", ". A timer then put back the name left in the
  loop variable, the last dragged layer's name, so the row showed another
  layer's name until the list rendered again (a drop or any change does
  that right away).
- New: the timer puts back the row's own name, as the pages panel does.
- Test: src/app/sidebars/layers-panel.test.ts, "shows every dragged layer
  name on the row while dragging, then its own again (BUG-159)" (fails
  with the old timer: the row shows "G" instead of "A").
- Parity exceptions: ui/layers/drag-reorders. Dragging row C (with A
  selected) showed "A" on C's row afterwards, the drag label of the
  selection; the `.fixed` file has "C" there and is otherwise equal.

## BUG-160 A second window of a document stops the page clip sync

Old code: designer.browser.dev.js module 1339, GPageProperties._windowEvent
(lines 105412-105458).

- Reproduce: open a document with a fixed-size page and choose View > New
  Window. Then change the page size to 0 x 0 (infinite) or switch pages
  with different clip settings.
- Old: on window activation the panel added its page listeners to the
  active scene and then removed them from the last scene. A second window
  of the same document has the same scene, so the listeners it had just
  added were removed. From then on Output/Full no longer followed page
  activation or page size changes.
- New: the listeners are removed from the last scene first and then added
  to the active one, so a second window keeps them.
- Test: src/app/inspector/page-properties.test.ts, "keeps listening to a
  document's scene when a second window of it activates (BUG-160)" (fails
  with the old order).
- Parity exceptions: none. No recorded scenario opens a second window of a
  document.

## BUG-161 Dragging a slice background colour writes `@cls` into the file

Old code: designer.browser.dev.js module 1272,
GSliceProperties._assignProperties (lines 90971-90974).

- Reproduce: select a slice, open its background color chooser and drag in
  it, then save.
- Old: the panel passed true as the third argument of setProperties, which
  is "custom", not "temporary". The preview went into the custom property
  `@cls`: the slice didn't show the color while dragging, and the last
  dragged color stayed in `@cls` and was saved with the file, since the
  node store copies every "@" key.
- New: the preview is a temporary change: the slice shows it while
  dragging, and the commit replaces it. Nothing is written to `@cls`.
- Test: src/app/inspector/document-panels.test.ts, "writes temporary
  changes as temporary values, the rest in one transaction" (fails with the
  old call).
- Parity exceptions: none. ui/inspector/slice records the panel without
  dragging the color.

## BUG-162 A non-number isometric grid angle stores NaN

Old code: designer.browser.dev.js module 1659, GSceneProperties, the
ga1/ga2 change handler (line 159789).

- Reproduce: open the document settings, set the grid to isometric and
  type a value the box accepts as an equation but that doesn't start with a
  number, such as "(30)", into one of the angle boxes.
- Old: the handler read the box with parseFloat and checked "not null and a
  number", which NaN passes. NaN was stored as the angle, the grid
  disappeared, and the file saved the angle as null.
- New: only a finite number is stored. Anything else puts the box back to
  the current angle, like the other grid boxes.
- Test: src/app/inspector/scene-properties-dom.test.ts, "keeps the
  isometric grid angle when the box doesn't start with a number (BUG-162)"
  (fails with the old check).
- Parity exceptions: none. No recorded scenario types into the angle boxes.

## BUG-163 The text panel stops updating for a family the font cache doesn't know

Old code: designer.browser.dev.js module 1701, weightsForFont (lines
167356-167365).

- Reproduce: select a text whose font family isn't in the font list (a
  missing font, or a family no provider lists) and look at the text panel.
- Old: weightsForFont read `isLocalFont` from the cache lookup before
  checking that the lookup found anything, so for an unknown family the
  promise rejected with a TypeError. The text panel awaits it, so its update
  stopped there: family, size, colour, weight and script kept the values of
  the previous selection (Q-325).
- New: an unknown family answers null like the other lookups, and the panel
  shows the text's values.
- Test: src/app/fonts/fonts-panel.test.ts, "reads names, styles and weights
  from the cache" (fails with the old code: the promise rejects with a
  TypeError).
- Parity exceptions: none. No recorded scenario reads the weights of a
  family the cache doesn't have.

## BUG-164 Fonts that can't be fetched stay pending forever

Old code: designer.browser.dev.js module 590 (bundled fonts provider, lines
26490-26506), module 1379 (Google fonts provider, lines 109908-109924) and
module 255, FontsProviderManager.resolveFont (lines 12188-12237).

- Reproduce: open a document that uses a bundled or Google font while the
  font file can't be fetched (offline in the desktop app, or the server
  answers 404), or whose file doesn't parse.
- Old: the providers download each font file once and queue further
  requests for it. A connection error failed only the request that started
  the download; the queued ones never heard back. A response outside
  200-299 called nobody and kept the file in the queue, so every later
  request for it waited too (Q-168). For a family a font list query had
  listed, the font manager did nothing on a connection error or on a file
  that doesn't parse (Q-170); offline the old app offered a retry dialog,
  which the port never shows. Those fonts stayed pending: the font wait
  after opening a document never ended and the missing-fonts dialog never
  opened.
- New: a failed download fails every request waiting for the file, with
  ConnectionError, or with UnknownError for a response outside 200-299, and
  the file is forgotten, so the next request downloads it again. For a
  listed family, a connection error or a file that doesn't parse goes on to
  the providers after the one that listed it; when none has the font the
  request fails and the missing-fonts dialog opens.
- Test: src/app/fonts/providers.test.ts, "fails every waiting request on a
  connection error or a 404, then downloads again"; and
  src/app/fonts/font-manager.test.ts, "goes on to the next provider when a
  listed font's download had no connection" and "goes on to the next
  provider when a listed font's file doesn't parse (BUG-164)". All fail
  with the old code: the requests are never answered.
- Parity exceptions: none. No recorded scenario downloads a font file that
  fails, and the font-manager scenarios only fail resolves with UnknownError.

## BUG-165 The first request to the imported fonts provider runs twice

Old code: designer.browser.dev.js module 1118, GImportedFontsProvider
initialize (line 67441), load (lines 67469-67474) and resolveFont's
callbacks (lines 67571-67582).

- Reproduce: after a page load, open a document with a font that isn't
  imported, or open the font list (the first query that reaches the
  imported fonts provider).
- Old: the first call before the provider had read its font list both
  waited in a callback list and was passed to initialize, which ran it once
  the list was read and then ran the callback list, which ran it again
  (Q-169). A first font request that the imported fonts don't have failed
  twice, so the Google and local providers were asked twice and the engine
  got two FontUnavailableEvents and two MissingFontEvents for the same
  font. A first font list query answered twice, so the providers after it
  were asked twice and their families could show up twice in that list.
- New: the first call waits only in the callback list and runs once.
- Test: src/app/fonts/providers.test.ts, "runs its first request once, like
  later ones" and "answers its first list query once (BUG-165)" (both fail
  with the old code: the call is answered twice).
- Parity exceptions: ui/editor/font-list.dom. The font list asks every
  provider for its first page, so the doubled first answer of the imported
  fonts provider added each web font row twice (once without its preview).
  The `.fixed` file is the old dump without those 1,306 doubled rows. The
  scenario also shows removed features (DROP-002, DROP-006); the dump with
  only those removed is kept as font-list.dom.dropped.json, which the
  DROP check compares.

## BUG-166 Layer and page names are read as HTML

Old code: designer.browser.dev.js module 1351 (the layer row title, line
107382, `.html(name)`), module 1717 (the page row title and its drag
label, lines 171568, 171587, 171597) and module 1706 (the layer drag
label, lines 168182, 168192).

- Reproduce: name a layer or a page `a <b>x</b>`, `a<b` or `a &amp; b`
  and look at its row, drag it, and double-click it to rename.
- Old: the layers and pages panels inserted the stored name as HTML.
  Names are stored with "<" and ">" escaped as `&lt;` and `&gt;` (the
  name filter of GBlock), so these came back as typed, but every other
  entity in a name was decoded: `a &amp; b` showed `a & b`, and the
  rename field (the row's text) offered `a & b` too.
- New: the rows, the drag labels, the rename field and the symbol
  tooltip in the symbols panel show the name as typed, as text: the
  stored `&lt;` and `&gt;` become "<" and ">" again, nothing else is
  decoded and nothing is read as markup. Renaming stores what the old app
  stored (typing `a<b` stores `a&lt;b`). The symbol tooltip set its title
  as text and showed the stored `&lt;`; it now shows "<" like the rows.
  The pages dropdown in the toolbar and the page and symbol inspectors
  (title, master page and symbol lists) show names the same way.
- Test: src/app/sidebars/layers-panel.test.ts, "shows a layer name as
  typed, as text and not as markup (BUG-166)", "renames a layer with < in
  its name the way the old app stored it (BUG-166)" and "shows the
  dragged layer names as typed while dragging (BUG-166)";
  src/app/sidebars/pages-panel.test.ts, the same three for pages; and
  src/app/sidebars/symbols-panel.test.ts, "shows the symbol name in the
  tooltip as typed (BUG-166)". All fail with the stored names shown as
  they are.
- Parity exceptions: none. Names with markup only appear in engine-model
  and import-export/meta scenarios, which don't render the panels.

## BUG-167 Menu captions and tab titles are read as HTML

Old code: designer.browser.dev.js module 339 (GMenuItem.setCaption,
lines 14297-14307, `.html()`), module 1500 (GHeader._addWindowTab and
_documentEvent, lines 128585 and 128677) and module 1303 (GContextMenu,
the Select hit list, lines 100830-100855).

- Reproduce: save a file as `a<b>.gvdesign` or rename a tab to `a&amp;b`
  and look at the tab. Or name a layer `a<b>`, right-click it on the
  canvas and open Select.
- Old: captions and tab titles were inserted as HTML. The tab of
  `a<b>.gvdesign` showed "a" and a bold ".gvdesign", and `a&amp;b`
  showed "a&b". Layer names are stored with "<" and ">" escaped, so in
  the Select list the HTML turned them back and `a<b>` showed as typed.
- New: captions and tab titles are set as text and show exactly what was
  typed. The Select list turns the stored "&lt;" and "&gt;" of a layer
  name back first, so `a<b>` still shows "1. a<b>".
- Test: src/app/menus/header.test.ts, "shows a title with < > and & as
  typed, set as text (BUG-167)"; src/app/menus/menu.test.ts, "shows
  captions as text and icons as an <i> with the class names" (both fail
  when the text goes in through innerHTML); src/app/menus/context-menu.test.ts,
  "shows a hit's name in Select as typed, not as stored (BUG-167)" (fails
  without the decoding: "1. a&lt;b&gt; & c").
- Parity exceptions: none. The ui/context Select scenarios use names
  without "<", ">" or "&".

## BUG-168 Selecting a layer whose row isn't shown throws in the layers panel

Old code: designer.browser.dev.js module 1706, the style update timer of
the flag handler (lines 168611-168613) and the row style update (lines
168643-168661).

- Reproduce: select an element inside a collapsed group (on the canvas),
  then click another row in the layers panel. The click changes the
  selection with style-only updates, so each changed node's row is
  restyled in a timer.
- Old: the row style update read the row element of every changed node.
  A node whose row was never rendered (inside a collapsed group, or
  scrolled out before it was drawn) has none, and `element.parent()`
  threw a TypeError in the timer. Only the console saw it; the other rows
  were updated by their own timers.
- New: a node without a rendered row is skipped quietly. Its parent's row
  is still not restyled from there, as before; it is right again after
  the next render.
- Test: src/app/sidebars/layers-panel.test.ts, "with onlyUpdateStyle
  skips a row that was never rendered (BUG-168)" (fails with the old
  update: the timer throws).
- Parity exceptions: none.

## BUG-169 A long press on an SVG icon throws

Old code: designer.browser.dev.js module 1693
(GLongPressEvent._fireLongPressEvent, lines 165724-165741).

- Reproduce: long-press an icon drawn as SVG (an svg element or a path in
  it) outside the canvas.
- Old: after sending "long-press", the code called
  `parentElement.className.indexOf(...)`. Inside an SVG the class name is
  an SVGAnimatedString, which has no indexOf, so every long press put a
  TypeError in the console. The throw came after the event, so the
  release was not swallowed and its click still ran.
- New: only a string class name is checked. An SVG parent gives no error
  and, as before, the release is not swallowed.
- Test: src/editor/touch/long-press-event.test.ts, "doesn't swallow the
  release when the parent's className isn't a string (SVG)" (fails with
  the old check: the timer callback throws).
- Parity exceptions: none.

## BUG-170 Rulers can keep the old theme's colours after a theme switch

Old code: designer.browser.dev.js module 1491 (GDesigner._setTheme, lines
123731-123760).

- Reproduce: switch between the light and dark theme in the settings
  while a document is open, with rulers on.
- Old: the new stylesheet link was set and the callback (guide colours,
  rulers recreated, label colour) ran when `$(link).load(url)` had
  fetched the CSS text. That races with the browser applying the
  stylesheet. The rulers read their colours from the stylesheet, so when
  the fetch won they were drawn with the previous theme's colours.
- New: the callback waits for both the fetch and the link's load (or
  error). When the href doesn't change and the sheet is there, it waits
  only for the fetch, as before.
- Test: src/app/themes/theme.test.ts, "recreates the rulers only once the
  new stylesheet has loaded, not when the fetch is done (BUG-170)" (fails
  with the old callback: the rulers are recreated before the link loads).
- Parity exceptions: none.

## BUG-171 The web fonts tab would disable a missing system fonts provider

Old code: designer.browser.dev.js module 1700 (the font list's tab click
handler, lines 166810-166811).

- Reproduce: open the font list outside the desktop app and click the
  web fonts tab.
- Old: the handler pushed the container's system fonts provider to the
  providers to disable only when there was none (`d || c.push(d)`), so it
  pushed either nothing or null. The old browser container always had a
  provider, so nothing changed for the user, but a container without one
  made disableProviders throw on the null.
- New: nothing is pushed. The other tabs' providers are disabled as
  before.
- Test: src/app/fonts/fonts-button.test.ts, "builds the tabs and the
  panel in the font list overlay" (checks the exact list given to
  disableProviders; a pushed null fails it).
- Parity exceptions: none.

## BUG-172 The merge tool menu throws without the merge action

Old code: designer.browser.dev.js module 1541 (GToolbar._createMergeMenu,
lines 141177-141189).

- Reproduce: not reachable in the old app; the merge action is always
  registered.
- Old: the menu called getSubActions on `getAction(...)` without a check,
  so a missing action threw while the toolbar was built.
- New: without the action the menu stays empty.
- Test: none.
- Parity exceptions: none.

## BUG-173 A divider between top-level menus breaks the main menu build

Old code: designer.browser.dev.js module 1491 (GDesigner._createMainMenu,
lines 123373-123374).

- Reproduce: not reachable in the old app; it needs an action whose
  top-level category has a group part, which the full action table never
  has.
- Old: the final loop passed every root entry, dividers included, to the
  menu builder, which read `items.length` of the divider and threw.
- New: root entries that aren't menus are skipped.
- Test: none.
- Parity exceptions: none.

## BUG-174 Painting during rendering throws for a graphic outside every tile

Old code: chunk.vendor.js, the scene widget's _finishPaint (lines
63176-63183).

- Reproduce: not reachable; it needs RendererConfig.DRAW_DURING_RENDERING,
  which nothing sets.
- Old: _finishPaint read the canvas of the tile holding the graphic
  without a check. With no tile it threw, and the render callback skipped
  resetting its in-progress flag and restoring noWebGL.
- New: without a tile _finishPaint returns, and the render callback goes
  on as for any other paint.
- Test: none.
- Parity exceptions: none.

## BUG-175 Compact path data is misread

Old code: chunk.vendor.js module 1391, normalizePathData.

- Reproduce: import `<path d="M50 50a2.5 2.5 0 01-.8 1.9z"/>`, the way
  SVGO and most design tools write arcs.
- Old: regular expressions split the two arc flags from each other and from
  the next number only for the first arc after an A, and only when both radii
  and the rotation were whole numbers. All later numbers of the path shifted,
  so letters and round shapes lost pieces or vanished. An arc with a radius of
  0 was skipped.
- New: pathTokens reads the data by SVG's grammar, up to the first mistake.
  An arc without a radius is a line to its end point.
- Test: src/io/import/svg/svg-parser.test.ts, "pathTokens" and "path
  import". Fails with the old code.
- Parity exceptions: io-import-svg/paths-svg. The .fixed files were compared
  with Chromium's rendering of the same SVG.

## BUG-176 Path segments after a close are lost

Old code: chunk.vendor.js module 1391, svg.Element.path.

- Reproduce: import `<path d="M20 20h40v40zl-10 5v9"/>`.
- Old: H and V right after a Z started a sub-path at the close vertex, whose
  position is undefined. L, C, S, Q, T and A were added without a new
  sub-path and dropped.
- New: every segment after a Z starts a new sub-path where the closed one
  started.
- Test: src/io/import/svg/svg-parser.test.ts, "starts a new sub-path where
  the closed one started (BUG-176)". Fails with the old code.
- Parity exceptions: io-import-svg/paths-svg. The .fixed files were compared
  with Chromium's rendering of the same SVG.

## BUG-177 Smooth curves reflect the wrong point

Old code: chunk.vendor.js module 1391, svg.Element.path.

- Reproduce: import `<path d="M10 50s20-40 40 0 20 40 40 0"/>`.
- Old: whether S and T mirror the last control point depended on the command
  before, so the second segment of one S after a line didn't connect smoothly.
  T also mirrored the control point of a cubic curve, and S that of a
  quadratic one.
- New: S mirrors after a cubic segment, T after a quadratic one, also within
  one command.
- Test: src/io/import/svg/svg-parser.test.ts, "reflects the control point of
  the last segment of the same kind only (BUG-177)". Fails with the old
  code.
- Parity exceptions: io-import-svg/paths-svg. The .fixed files were compared
  with Chromium's rendering of the same SVG.

## BUG-178 Gradient stops without a color are opaque

Old code: chunk.vendor.js module 1391, svg.Element.stop.

- Reproduce: import a gradient with `<stop offset="0" stop-opacity="0"/>`, a
  usual way to write a shadow that fades out.
- Old: without a stop-color the stop got no color at all, and the gradient
  used opaque black instead, whatever its stop-opacity. A soft shadow over a
  picture became a black box. currentColor did the same.
- New: such a stop is black with its stop-opacity, currentColor is the color
  property, and stop-opacity multiplies the alpha of the color.
- Test: src/io/import/svg/svg-parser.test.ts, "keeps the opacity of a stop
  without a color (BUG-178)". Fails with the old code.
- Parity exceptions: none.

## BUG-179 Imported gradients have the wrong direction, length or position

Old code: chunk.vendor.js module 1391, svg.Element.linearGradient and
radialGradient.

- Reproduce: import a rectangle that isn't square with a diagonal gradient,
  or any shape with a user space radial gradient, as Illustrator and Figma
  write them.
- Old: a linear gradient was turned into an angle and stop positions on the
  page, while Gravit paints gradients in the unit square of the box. Only
  horizontal ones and square boxes came out right; vertical ones started in
  the middle. User space circles kept pixels where fractions belong, a
  gradientTransform was mostly ignored, x2 had no default when another
  coordinate was set, an href gave only the stops of the next gradient, and a
  gradient without length gave no fill.
- New: the gradient's own space is mapped into the unit square as a whole. A
  circle that isn't one there gets its shape from the gradient's transform.
  Missing attributes come from the href chain or the defaults, and a gradient
  without length has its last color.
- Test: src/io/import/svg/svg-parser.test.ts, "gradient import". Fails with
  the old code.
- Parity exceptions: import-export/import/open/svg-paint.svg,
  io-import-svg/gradients-svg, io-import-svg/paint-svg,
  io-import-svg/roundtrip-shapes-plain-svg. The .fixed files were compared
  with Chromium's rendering of the same SVG.

## BUG-180 The opacity of a group applies again to its children

Old code: chunk.vendor.js module 1391, svg.Element.RenderedElementBase.

- Reproduce: import `<g opacity=".5"><rect .../><rect .../></g>`.
- Old: the importer looked opacity up like an inherited property, so the group
  got 0.5 and each rectangle too. When the group was the only thing in the
  file, File > Open put its children on the page without it (GDocument.load).
- New: only the element with the opacity fades. The opacity of an <svg> goes
  on its group, and opening a file keeps a group with an opacity, or with
  effects over several children. The parts of a text are nodes of their own
  and still take the opacity of their text.
- Test: src/io/import/svg/svg-parser.test.ts, "opacity import (BUG-180)",
  and src/app/document/open-import-batch.test.ts, "keeps a group that fades
  as a whole (BUG-180)". Fails with the old code.
- Parity exceptions: import-export/import/drop/svg-structure.svg,
  import-export/import/drop/svg-structure.svg.doc,
  import-export/import/open/svg-single-group.svg,
  import-export/import/open/svg-single-group.svg.render,
  import-export/import/open/svg-structure.svg,
  import-export/import/open/svg-structure.svg.render,
  io-import-svg/roundtrip-shapes-plain-svg, io-import-svg/single-group-svg,
  io-import-svg/single-group-svg-into-group, io-import-svg/structure-svg,
  io-import-svg/structure-svg-into-group, io-import-svg/styles-svg,
  io-import-svg/use-symbol-svg. The .fixed files were compared with
  Chromium's rendering of the same SVG.

## BUG-181 Clip paths ignore clip-rule and cut out where their shapes overlap

Old code: chunk.vendor.js module 1391, svg.Element.clipPath.

- Reproduce: import a shape with a clip path of two overlapping shapes, or of
  one path with `clip-rule="evenodd"`.
- Old: the fill rule came from fill-rule. Several shapes were run together
  into one path, so an overlap of shapes drawn in opposite directions became a
  hole. clipPathUnits and the transform of the clipPath were ignored, and a
  text in a clip path failed the whole import.
- New: each shape follows its clip-rule, and the shapes are united. Units and
  transform count (box units on a <g> don't yet). A text is left out. An
  element with an empty clip path is hidden.
- Test: src/io/import/svg/svg-parser.test.ts, "clip path import (BUG-181)".
  Fails with the old code.
- Parity exceptions: import-export/import/open/svg-clip-mask-filter.svg,
  import-export/import/open/svg-clip-mask-filter.svg.render,
  io-import-svg/clip-mask-filter-svg, io-import-svg/clips-svg. The .fixed
  files were compared with Chromium's rendering of the same SVG.

## BUG-182 A filter region resizes the element

Old code: chunk.vendor.js module 1391, svg.Element.filter.

- Reproduce: import a shape with a filter that has x, y, width and height, as
  nearly every blur or shadow does (Gravit's own SVG export included).
- Old: the element was stretched to the filter region, with percentages taken
  from the view port, so it covered large parts of the page. A group got the
  region as its frame, which cut its content off.
- New: the region is ignored. Gravit's effects have none.
- Test: src/io/import/svg/svg-parser.test.ts, "leaves the element its size,
  whatever the filter region (BUG-182)". Fails with the old code.
- Parity exceptions: import-export/import/open/svg-clip-mask-filter.svg,
  import-export/import/open/svg-clip-mask-filter.svg.render,
  io-import-svg/clip-mask-filter-svg, io-import-svg/filters-svg,
  io-import-svg/roundtrip-effects-plain-svg. The .fixed files were compared
  with Chromium's rendering of the same SVG.

## BUG-183 Blurs and shadows ignore the scale of the SVG

Old code: chunk.vendor.js module 1391, svg.Element.feGaussianBlur and
feDropShadow.

- Reproduce: import a blurred shape in a `<g transform="scale(.5)">`, or a
  thin line with a wide blur.
- Old: the blur radius and the shadow's offset were used as they are, whatever
  the transforms around the element. A blur wider than the element was made
  more than five times weaker.
- New: radius and offset follow the element's transform.
- Test: src/io/import/svg/svg-parser.test.ts, "scales the blur with the
  element and doesn't cap it (BUG-183)". Fails with the old code.
- Parity exceptions: io-import-svg/filters-svg. The .fixed files were
  compared with Chromium's rendering of the same SVG.

## BUG-184 The page of an SVG without width and height has the wrong size

Old code: chunk.vendor.js module 1390 (GSVGImport).

- Reproduce: open an SVG with `viewBox="50 30 200 100"` and no width and
  height, or with only one of them.
- Old: the origin of the viewBox was taken off its size (150 x 70), a viewBox
  with commas gave no size, and a single width or height was ignored.
- New: the page is 200 x 100. With one of the two set, the other follows from
  the viewBox.
- Test: src/io/import/svg/svg-parser.test.ts, "takes the page size from the
  viewBox, whatever its origin (BUG-184)". Fails with the old code.
- Parity exceptions: none.

## BUG-185 A scaled viewBox is misplaced

Old code: chunk.vendor.js module 1391, svg.AspectRatio.

- Reproduce: import a nested `<svg>` with a viewBox, or a file whose viewBox
  doesn't start at 0 and is scaled to its width and height.
- Old: aligning, scaling and moving were appended to the page's transform in
  the wrong order, so the offsets weren't scaled and nested SVGs landed far off
  the page. Each nested <svg> also left its size behind for the percentages
  after it.
- New: the viewBox is moved to 0, scaled and aligned inside its parent. The
  view port goes back to the parent's after a nested <svg>.
- Test: src/io/import/svg/svg-parser.test.ts, "size and names", and
  src/io/import/svg/svg-values.test.ts, "maps the viewBox into a view port
  inside a scaled context (BUG-185)". Fails with the old code.
- Parity exceptions: import-export/import/drop/svg-structure.svg,
  import-export/import/drop/svg-structure.svg.doc,
  import-export/import/open/svg-structure.svg,
  import-export/import/open/svg-structure.svg.render,
  io-import-svg/structure-svg, io-import-svg/structure-svg-into-group,
  io-import-svg/viewbox-aspect-svg. The .fixed files were compared with
  Chromium's rendering of the same SVG.

## BUG-186 A see-through border with an rgb() color is opaque

Old code: chunk.vendor.js module 1391, svg.Element.RenderedElementBase.

- Reproduce: import `<rect stroke="rgb(1,2,3)" stroke-opacity=".5"/>`.
- Old: the CSS color parser gives rgb() and hsl() colors without an alpha one
  of 100. The importer capped that for fills but not for borders, so the
  opacity became 50 (5000%).
- New: capped for borders and gradient stops too.
- Test: src/io/import/svg/svg-parser.test.ts, "keeps the stroke-opacity of a
  border with an rgb() color (BUG-186)". Fails with the old code.
- Parity exceptions: none.

## BUG-187 Most CSS selectors of an SVG are ignored

Old code: chunk.vendor.js module 1391, svg.Element.style and
ElementBase.

- Reproduce: import an SVG with `<style>g .c { fill: #fa0 }</style>`, or with
  `fill: #0a0 !important`.
- Old: rules were looked up by the element's tag, class or id. A selector of
  several parts never matched, !important made the value invalid (black),
  and the order of the names in the class attribute decided instead of the
  rules' weight. Rules only reached elements after the <style>.
- New: svg-css.ts matches selectors by the element's place in the tree and
  sorts the rules by weight and order. Rules for print and dark mode and
  selectors it doesn't know (:hover) are left out. A color it can't read
  leaves the one before it.
- Test: src/io/import/svg/svg-parser.test.ts, "style sheets (BUG-187)".
  Fails with the old code.
- Parity exceptions: io-import-svg/styles-svg. The .fixed files were
  compared with Chromium's rendering of the same SVG.

## BUG-188 CSS colors without commas, with alpha digits or a gradient before them are wrong

Old code: chunk.vendor.js module 17, GRGBColor.parseCSSColor, as the
importer used it.

- Reproduce: import a shape with `fill="rgb(255 0 0 / 50%)"`, `#f008` or
  `url(#missing) #0af`.
- Old: the engine's color parser only knows the forms with commas and hex
  colors of 3 or 6 digits. The others came out black, or green for #f008.
- New: svg-color.ts reads them for the importer, also color(srgb ...) and
  color(display-p3 ...). The engine's own parser is unchanged.
- Test: src/io/import/svg/svg-parser.test.ts, "colors (BUG-188)". Fails with
  the old code.
- Parity exceptions: io-import-svg/roundtrip-shapes-plain-svg. The .fixed
  files were compared with Chromium's rendering of the same SVG.

## BUG-189 Dashes from CSS, long dash patterns and dash offsets are lost

Old code: chunk.vendor.js module 1391, svg.Element.RenderedElementBase.

- Reproduce: import `<path style="stroke-dasharray: 10 5" .../>`, a dash
  pattern of 6 values, one with stroke-dashoffset, or a dashed line in a
  scaled group.
- Old: only the attribute was read, up to 4 values, without the offset and
  without the scale the border's width got.
- New: all of it counts. Gravit has no dash offset, so the pattern itself is
  turned to start there. In a group that is stretched one way only, a border
  has no single width; a plain one becomes a filled outline next to the shape.
- Test: src/io/import/svg/svg-parser.test.ts, "border import (BUG-189)".
  Fails with the old code.
- Parity exceptions: io-import-svg/shapes-svg-base-size,
  io-import-svg/styles-svg. The .fixed files were compared with Chromium's
  rendering of the same SVG.

## BUG-190 Compact transforms are misread and scale(0) is ignored

Old code: chunk.vendor.js module 1391, svg.Transform.

- Reproduce: import `<rect transform="translate(30-10)scale(.5.8)" .../>`, as
  SVGO writes it, or `transform="scale(0)"`.
- Old: numbers were split at spaces and commas only, and a scale of 0 counted
  as 1, so hidden objects appeared at full size.
- New: numbers are found by their form. Something scaled to nothing is
  imported as a hidden object.
- Test: src/io/import/svg/svg-parser.test.ts, "transform lists (BUG-190)".
  Fails with the old code.
- Parity exceptions: none.

## BUG-191 Copies of groups and symbols land in the wrong place

Old code: chunk.vendor.js module 1391, svg.Element.use and symbol.

- Reproduce: import an SVG with two `<use>` of the same `<g>`, or an icon
  sprite made of `<symbol viewBox="0 0 24 24">`.
- Old: the position of the use was set on the copied group, whose content
  stayed where it was. A symbol gave its first shape only, without its
  viewBox and the size of the use, and also appeared without a use. The use's
  fill replaced the fill of the copied shape.
- New: the use is a group with its own settings around the copy, which
  inherits from it, or just the copy when that is a single object. An element
  that contains itself is left out.
- Test: src/io/import/svg/svg-parser.test.ts, "use and symbol (BUG-191)".
  Fails with the old code.
- Parity exceptions: import-export/import/drop/svg-structure.svg,
  import-export/import/drop/svg-structure.svg.doc,
  import-export/import/open/svg-structure.svg,
  import-export/import/open/svg-structure.svg.render,
  io-import-svg/structure-svg, io-import-svg/structure-svg-into-group,
  io-import-svg/use-symbol-svg. The .fixed files were compared with
  Chromium's rendering of the same SVG.

## BUG-192 Imported images are stretched or missing

Old code: chunk.vendor.js module 1391, svg.Element.image.

- Reproduce: import an `<image>` whose picture has other proportions than its
  width and height, or one without them.
- Old: the picture was stretched to width and height, and one without them had
  no size.
- New: preserveAspectRatio decides, by default the whole picture in the
  middle. "slice" crops the image. A missing width or height comes from the
  picture.
- Test: src/io/import/svg/svg-parser.test.ts, "fits the picture by
  preserveAspectRatio or its own size (BUG-192)". Fails with the old code.
- Parity exceptions: io-import-svg/images-svg-placed. The .fixed files were
  compared with Chromium's rendering of the same SVG.

## BUG-193 Masks with gradients or grays are ignored

Old code: chunk.vendor.js module 1391, svg.Element.mask.

- Reproduce: import a shape with a mask that fades from white to black.
- Old: every mask became an outline, whatever the colors in it. Two white
  shapes only let through where both were, black ones cut first or last at
  random, and a masked border was halved and moved inside. A mask with a group
  in it could fail the import.
- New: plain black and white shapes are joined and cut in their order.
  Otherwise the element goes into a group with a mask layer whose alpha is
  the brightness of the mask (or its alpha, for mask-type: alpha). Pictures in
  a mask count by their alpha.
- Test: src/io/import/svg/svg-parser.test.ts, "mask import (BUG-193)". Fails
  with the old code.
- Parity exceptions: import-export/import/open/svg-clip-mask-filter.svg,
  import-export/import/open/svg-clip-mask-filter.svg.render,
  io-import-svg/clip-mask-filter-svg, io-import-svg/mask-empty-svg,
  io-import-svg/mask-many-svg, io-import-svg/mask-one-svg,
  io-import-svg/mask-paths-svg. The .fixed files were compared with
  Chromium's rendering of the same SVG.

## BUG-194 Markers are missing

Old code: chunk.vendor.js module 1391, svg.Element.marker.

- Reproduce: import a path with `marker-end="url(#arrow)"`.
- Old: the marker code of canvg only drew on a canvas and was never reached.
- New: a copy of the marker stands at each start, middle or end point, turned
  with the path and scaled with its border. They are in a group with the path.
- Test: src/io/import/svg/svg-parser.test.ts, "marker import (BUG-194)".
  Fails with the old code.
- Parity exceptions: import-export/import/open/svg-markers-image.svg,
  import-export/import/open/svg-markers-image.svg.render,
  io-import-svg/markers-image-svg, io-import-svg/markers-image-svg-placed.
  The .fixed files were compared with Chromium's rendering of the same SVG.

## BUG-195 Blend modes are dropped

Old code: chunk.vendor.js module 1391, svg.Element.RenderedElementBase.

- Reproduce: import a shape with `style="mix-blend-mode: multiply"`, or an SVG
  exported from Gravit with a blend mode.
- Old: the property wasn't read.
- New: it is the object's blend mode, on the clip path or mask when there is
  one around the object.
- Test: src/io/import/svg/svg-parser.test.ts, "imports blend modes
  (BUG-195)". Fails with the old code.
- Parity exceptions: import-export/import/open/svg-paint.svg,
  io-import-svg/paint-svg. The .fixed files were compared with Chromium's
  rendering of the same SVG.

## BUG-196 Shadows from other tools are lost and inner shadows become drop shadows

Old code: chunk.vendor.js module 1391, svg.Element.filter.

- Reproduce: import a rectangle with a shadow exported from Figma, or an inner
  shadow exported from Gravit.
- Old: an offset and a blur before a blend or composite were a drop shadow in
  the color of the first feFlood, which Figma leaves transparent. Inner shadows
  matched too. With a feMerge the element itself was blurred.
- New: svg-filters.ts follows the primitives by their inputs and results.
  feColorMatrix recolors the fills and borders of the element. Noise, lights
  and pictures in filters have no counterpart and are left out, and so are
  color changes of images.
- Test: src/io/import/svg/svg-filters.test.ts. Fails with the old code.
- Parity exceptions: import-export/import/open/svg-clip-mask-filter.svg,
  import-export/import/open/svg-clip-mask-filter.svg.render,
  io-import-svg/clip-mask-filter-svg, io-import-svg/color-matrix-svg,
  io-import-svg/filters-svg, io-import-svg/roundtrip-effects-plain-svg. The
  .fixed files were compared with Chromium's rendering of the same SVG.

## BUG-197 Parts of a text land in the corner of the page

Old code: chunk.vendor.js module 1391, svg.Element.text.

- Reproduce: import `<text x="20" y="50">One <tspan fill="red">two</tspan>
  three</text>`.
- Old: a tspan was placed by its own x and y, so one without them was at 0, 0.
  Text after a tspan was added to that tspan, and the space between two tspans
  was lost. A text with a gradient fill was often invisible, since its box was
  never measured. A textPath whose path is in <defs> was left off the path.
- New: text is collected in its order, spaces are collapsed as in browsers,
  and the parts are placed one after the other once all fonts are there, by
  the anchor of the whole line. x and y start a new line, dx and dy shift.
- Test: src/io/import/svg/svg-text-import.test.ts, "BUG-197: text in several
  parts". Fails with the old code.
- Parity exceptions: import-export/import/open/svg-text.svg,
  import-export/import/open/svg-text.svg.render,
  io-import-svg/roundtrip-text-plain-svg, io-import-svg/text-encodings-svg,
  io-import-svg/text-layout-svg, io-import-svg/text-svg. The .fixed files
  were compared with Chromium's rendering of the same SVG.

## BUG-198 Moved, nested and text clip paths are ignored

Old code: chunk.vendor.js module 1391, svg.Element.clipPath.

- Reproduce: import a shape clipped by `<clipPath><use href="#p" x="20"/>
  </clipPath>` or by a clip path with a text in it.
- Old: the position of the use, a clip-path on the clipPath and
  clipPathUnits were ignored, and a text failed the import.
- New: the content of a clip path is built like any other. Letters clip as a
  mask layer, so the text stays a text.
- Test: src/io/import/svg/svg-parser.test.ts, "clip path import (BUG-181)",
  and src/io/import/svg/svg-text-import.test.ts, "masks an element by the
  text in its clip path (BUG-198)". Fails with the old code.
- Parity exceptions: none.

## BUG-199 Gradient and pattern fills come after the border

Old code: chunk.vendor.js module 1391, svg.Element.RenderedElementBase.

- Reproduce: import a shape filled with a gradient and look at its layers in
  the file.
- Old: gradient and pattern fills were promises, so they were added after the
  import had called back and after the border.
- New: they are there when the import calls back, in the usual order. Only a
  text waits for its fonts, and the import waits with it.
- Test: src/io/import/svg/svg-parser.test.ts, "gradient import". Fails with
  the old code.
- Parity exceptions: import-export/import/open/svg-paint.svg,
  io-import-svg/gradients-svg, io-import-svg/paint-svg,
  io-import-svg/patterns-svg, io-import-svg/patterns-svg-placed,
  io-import-svg/roundtrip-shapes-plain-svg, io-import-svg/text-layout-svg.
  The .fixed files were compared with Chromium's rendering of the same SVG.
