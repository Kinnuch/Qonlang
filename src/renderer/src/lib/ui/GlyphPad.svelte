<script lang="ts">
  /**
   * 手写板：现场画一个字，或者改内嵌字体里的字。画布是字体单位（一个 em = 1000），画着上伸线、大写高、x 高、基线、下伸线，
   * 左右两条竖线是字的起点和字宽（右边那条下面的小圆点可以拖）。
   * 字由两样东西组成：笔画（点列 + 粗细）和轮廓（填实的闭合路径，从字体载入或用形状工具拉出来的）。
   * 画笔带拉绳式防抖；形状拉矩形 / 椭圆 / 正多边形 / 直线；选择点选框选、拖着挪、拖角缩放；
   * 节点工具拖轮廓和笔画上的点；橡皮按圆形笔刷的轨迹擦除墨迹。选中的（没选就是整个字）可以改宽高、翻转、反向、勾线、加粗、复制。
   */
  import { onMount, untrack } from 'svelte'
  import { ui } from '$lib/state/ui.svelte'
  import { matchesShortcut, shortcutLabel, shortcutTitle } from '$lib/state/shortcuts.svelte'
  import { rangeFill } from '$lib/ui/rangeFill'
  import type { GlyphDrawing } from '$lib/core/model'
  import { GUIDES } from '$lib/script/drawnFont'
  import { drawingFromFont } from '$lib/script/fontBuild'
  import {
    strokeNodes,
    strokeWithNodes,
    moveStrokeNode,
    setStrokeNodeMode,
    insertStrokeNode,
    deleteStrokeNode,
    nearestStrokeSegment
  } from '$lib/script/glyphStrokeNodes'
  import {
    contourNodeSmooth,
    setContourNodeMode,
    moveContourNode,
    splitContourNode,
    deleteContourNode,
    nearestContourSegment
  } from '$lib/script/glyphContourNodes'
  import { eraseDrawing } from '$lib/script/glyphEraser'
  import GlyphEditorPanel from './GlyphEditorPanel.svelte'
  import {
    convertEditorSegment,
    copyEditorDrawing,
    editorBezierContour,
    normalizeEditorSettings,
    snapEditorPoint,
    type GlyphComponent,
    type GlyphEditorProject,
    type GlyphEditorSettings
  } from '$lib/script/glyphEditor'
  import {
    contourOutline,
    contourSvg,
    createStabilizer,
    ellipseContour,
    finishStroke,
    flattenContour,
    mapStroke,
    pointInPolygon,
    polyBox,
    polygonContour,
    polygonEdgeDist,
    rectContour,
    reverseContour,
    roundContour,
    scaleAbout,
    signedArea,
    strokeBox,
    strokeDist,
    transformContour,
    translate,
    unionBox,
    type Box,
    type GlyphContour,
    type PathCmd,
    type PointMap,
    type Pt
  } from '$lib/script/glyphGeometry'
  import { t } from '$lib/i18n/index.svelte'
  import GlyphTraceControls from './GlyphTraceControls.svelte'
  import {
    TRACE_CORNERS,
    defaultTracePose,
    dragTrace,
    fitTracingImage,
    sameTracePose,
    traceField,
    tracePlacement,
    type TraceFrame,
    type TraceHandle,
    type TracePose
  } from '$lib/script/traceTransform'
  import { GLYPH_IMAGE_ACCEPT, readGlyphImage } from '$lib/script/glyphRaster'
  import {
    PenLine,
    Shapes,
    MousePointer2,
    Spline,
    Eraser,
    Undo2,
    Redo2,
    Trash2,
    Square,
    Circle,
    Hexagon,
    Slash,
    FlipHorizontal2,
    FlipVertical2,
    Repeat2,
    SquareDashed,
    Bold,
    Copy,
    Link2,
    Link2Off,
    Scan,
    FileDown
  } from '@lucide/svelte'

  type Stroke = GlyphDrawing['strokes'][number]
  interface Snap {
    strokes: Stroke[]
    contours: GlyphContour[]
    advance: number
  }
  /** 一组对象：笔画下标、轮廓下标 */
  interface Idx {
    s: number[]
    c: number[]
  }
  type Tool = 'pen' | 'bezier' | 'shape' | 'select' | 'node' | 'erase'
  type ShapeKind = 'rect' | 'ellipse' | 'polygon' | 'line'
  /** 节点：轮廓第 cmd 条命令的第 slot 个点（0 终点、1 第一个控制点、2 第二个控制点），或笔画的第 pt 个点 */
  type NodeRef =
    | { kind: 'c'; i: number; cmd: number; slot: number }
    | { kind: 's'; i: number; pt: number; handle?: 'in' | 'out' }

  let {
    drawing,
    title,
    fontData = null,
    char = '',
    library = { presets: [] },
    components = [],
    componentMode = false,
    componentName = '',
    onlibrary = () => {},
    onsavecomponent = () => {},
    onsave,
    oncancel
  }: {
    drawing: GlyphDrawing | undefined
    title: string
    /** 这套文字内嵌字体的数据：有它才能「从字体载入」 */
    fontData?: ArrayBuffer | null
    /** 这个字形的字符，从字体里按它找字 */
    char?: string
    library?: GlyphEditorProject
    components?: GlyphComponent[]
    componentMode?: boolean
    componentName?: string
    onlibrary?: (library: GlyphEditorProject) => void
    onsavecomponent?: (name: string, drawing: GlyphDrawing) => void
    onsave: (d: GlyphDrawing, name?: string) => void
    oncancel: () => void
  } = $props()

  let traceInput: HTMLInputElement
  let traceUrl = $state('')
  let showTrace = $state(true)
  let traceError = $state('')
  let editingTrace = $state(false),
    traceLocked = $state(true)
  let traceHome = $state.raw<TraceFrame | null>(null)
  let tracePose = $state.raw<TracePose>(defaultTracePose())
  const traceBox = $derived(traceHome && tracePlacement(traceHome, tracePose))
  const traceTransform = $derived(
    traceBox ? `translate(${traceBox.cx} ${traceBox.cy}) rotate(${tracePose.rotation})` : ''
  )
  let tracePast = $state.raw<TracePose[]>([]),
    traceFuture = $state.raw<TracePose[]>([])
  function recordTrace(before: TracePose): void {
    if (sameTracePose(before, tracePose)) return
    tracePast = [...tracePast.slice(-99), before]
    traceFuture = []
  }
  function changeTrace(value: TracePose): void {
    const before = tracePose
    tracePose = value
    recordTrace(before)
  }
  function traceUndo(): void {
    const previous = tracePast.at(-1)
    if (!previous) return
    traceFuture = [...traceFuture, tracePose]
    tracePast = tracePast.slice(0, -1)
    tracePose = previous
  }
  function traceRedo(): void {
    const next = traceFuture.at(-1)
    if (!next) return
    tracePast = [...tracePast, tracePose]
    traceFuture = traceFuture.slice(0, -1)
    tracePose = next
  }
  let traceTicket = 0
  async function loadTrace(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement,
      file = input.files?.[0]
    input.value = ''
    if (!file) return
    const ticket = ++traceTicket
    traceError = ''
    try {
      const canvas = await readGlyphImage(file, true)
      if (ticket !== traceTicket) return
      traceHome = fitTracingImage(
        canvas.width,
        canvas.height,
        advance,
        GUIDES.ascender,
        GUIDES.descender
      )
      tracePose = defaultTracePose()
      tracePast = []
      traceFuture = []
      traceUrl = canvas.toDataURL('image/webp', 0.84)
      showTrace = true
    } catch (error) {
      if (ticket === traceTicket)
        traceError = t(
          error instanceof Error && error.message === 'IMAGE_TOO_LARGE'
            ? 'glyphPad.imageTooLarge'
            : 'glyphPad.imageUnreadable'
        )
    }
  }

  const MARGIN = 160
  const STAB_KEY = 'qianyuji.glyphPad.stabilizer'
  /** 打开时的样子：画板里改的是一份拷贝，点「保存」才写回字形 */
  const initial = untrack(() => drawing)
  const preset = untrack(() => library.presets.find((p) => p.id === library.defaultPresetId))
  const initialSettings = normalizeEditorSettings(preset?.settings)
  let editor = $state(initialSettings)
  let partName = $state(untrack(() => componentName))
  let curveNodes = $state<{ point: Pt; handle: Pt }[]>([])
  const gridId = $props.id()
  let strokes = $state<Stroke[]>(JSON.parse(JSON.stringify(initial?.strokes ?? [])) as Stroke[])
  let contours = $state<GlyphContour[]>(
    (initial?.contours ?? []).map((c) => ({
      ...c,
      smooth: c.smooth ? [...c.smooth] : undefined,
      cmds: c.cmds.map((x) => [...x] as PathCmd)
    }))
  )
  let advance = $state(initial?.advance ?? initialSettings.advance)
  let width = $state(
    preset ? initialSettings.width : (initial?.strokes.at(-1)?.width ?? initialSettings.width)
  )
  let eraserSize = $state(60)
  let eraserCursor = $state.raw<Pt | null>(null)
  let inkLayer: SVGGElement
  let eraserTrail = $state.raw<SVGPolylineElement>()
  const eraseMaskId = `${gridId}-erase`
  let tool = $state<Tool>('pen')
  let shapeKind = $state<ShapeKind>('rect')
  let sides = $state(6)
  let boldAmount = $state(30)
  let lockRatio = $state(true)
  let strength = $state(readStrength())
  let msg = $state('')

  function readStrength(): number {
    try {
      const raw = localStorage.getItem(STAB_KEY)
      const v = Number(raw)
      if (raw !== null && v >= 0 && v <= 10) return v
    } catch {
      /* 读不了就用默认 */
    }
    return 5
  }
  $effect(() => {
    const v = strength
    try {
      localStorage.setItem(STAB_KEY, String(v))
    } catch {
      /* 存不了就算了 */
    }
  })

  // ───── 撤销 / 重做 ─────
  let history: Snap[] = []
  let future: Snap[] = []
  const snap = (): Snap => ({
    strokes: $state.snapshot(strokes) as Stroke[],
    contours: $state.snapshot(contours) as GlyphContour[],
    advance
  })
  function pushHistory(s: Snap): void {
    history.push(s)
    if (history.length > 200) history.shift()
    future = []
  }
  function remember(): void {
    pushHistory(snap())
  }
  /** 拖动类操作：按下时记下原样，真的改了才进撤销栈 */
  let pending: Snap | null = null
  function changed(): void {
    if (pending) {
      pushHistory(pending)
      pending = null
    }
  }
  function clearSelection(): void {
    selS = []
    selC = []
    nodeTarget = null
    selNode = null
  }
  function changeEditor(next: GlyphEditorSettings): void {
    if (advance !== next.advance) {
      remember()
      advance = next.advance
    }
    width = next.width
    editor = normalizeEditorSettings(next)
  }
  function currentSettings(): GlyphEditorSettings {
    return { ...editor, advance, width }
  }
  function componentDrawing(): GlyphDrawing {
    const idx = hasSel
      ? { s: selS, c: selC }
      : { s: strokes.map((_, i) => i), c: contours.map((_, i) => i) }
    return copyEditorDrawing({
      advance,
      strokes: idx.s.map((i) => strokes[i]),
      contours: idx.c.map((i) => contours[i])
    })
  }
  function saveComponent(): void {
    if (empty || !partName.trim()) return
    onsavecomponent(partName.trim(), componentDrawing())
    msg = t('glyphEditor.componentSaved')
  }
  function insertComponent(part: GlyphComponent): void {
    const d = copyEditorDrawing(part.drawing)
    if (!d.strokes.length && !d.contours?.length) return
    remember()
    selS = d.strokes.map((_, i) => strokes.length + i)
    selC = (d.contours ?? []).map((_, i) => contours.length + i)
    strokes = [...strokes, ...d.strokes]
    contours = [...contours, ...(d.contours ?? [])]
    tool = 'select'
    nodeTarget = null
    selNode = null
  }
  function editSegment(kind: 'L' | 'Q' | 'C' | 'split'): void {
    if (selNode?.kind !== 'c') return
    const { i, cmd } = selNode
    const c = contours[i]
    const next = kind === 'split' ? splitContourNode(c, cmd) : convertEditorSegment(c, cmd, kind)
    if (next === c) return
    remember()
    contours = contours.map((c, k) => (k === i ? next : c))
    selNode = { kind: 'c', i, cmd, slot: 0 }
  }
  function setNodeMode(mode: 'smooth' | 'corner'): void {
    const ref = selNode
    if (!ref) return
    if (ref.kind === 's') {
      if (ref.handle) return
      const next = setStrokeNodeMode(strokes[ref.i], ref.pt, mode)
      if (next !== strokes[ref.i]) {
        remember()
        strokes = strokes.map((s, i) => (i === ref.i ? next : s))
      }
    } else {
      if (ref.slot !== 0) return
      const next = setContourNodeMode(contours[ref.i], ref.cmd, mode)
      if (next !== contours[ref.i]) {
        remember()
        contours = contours.map((c, i) => (i === ref.i ? next : c))
      }
    }
  }
  function insertNode(): void {
    const ref = selNode
    if (!ref) return
    if (ref.kind === 's') {
      const segment = Math.max(0, ref.pt - 1),
        next = insertStrokeNode(strokes[ref.i], segment)
      if (next !== strokes[ref.i]) {
        remember()
        strokes = strokes.map((s, i) => (i === ref.i ? next : s))
        selNode = { kind: 's', i: ref.i, pt: segment + 1 }
      }
    } else editSegment('split')
  }
  function insertAt(event: MouseEvent): void {
    if (editingTrace) return
    if (tool !== 'node') return
    const point = toFont(event),
      target = nodeTarget ?? hitItem(point)
    if (!target) return
    if (target.kind === 's') {
      const hit = nearestStrokeSegment(strokes[target.i], point, 12 * upp)
      if (!hit || hit.t <= 0.001 || hit.t >= 0.999) return
      const next = insertStrokeNode(strokes[target.i], hit.index, hit.t)
      remember()
      strokes = strokes.map((s, i) => (i === target.i ? next : s))
      nodeTarget = target
      selNode = { kind: 's', i: target.i, pt: hit.index + 1 }
    } else {
      const hit = nearestContourSegment(contours[target.i], point, 12 * upp)
      if (!hit) return
      const next = splitContourNode(contours[target.i], hit.index, hit.t)
      remember()
      contours = contours.map((c, i) => (i === target.i ? next : c))
      nodeTarget = target
      selNode = { kind: 'c', i: target.i, cmd: hit.index, slot: 0 }
    }
    event.preventDefault()
    event.stopPropagation()
  }
  function finishCurve(): void {
    const c = editorBezierContour($state.snapshot(curveNodes))
    if (!c) return
    remember()
    const i = contours.length
    contours = [...contours, c]
    curveNodes = []
    tool = 'node'
    nodeTarget = { kind: 'c', i }
    selNode = { kind: 'c', i, cmd: 1, slot: 0 }
  }
  function restore(s: Snap): void {
    strokes = s.strokes
    contours = s.contours
    advance = s.advance
    clearSelection()
  }
  function undo(): void {
    const prev = history.pop()
    if (!prev) return
    future.push(snap())
    restore(prev)
  }
  function redo(): void {
    const next = future.pop()
    if (!next) return
    history.push(snap())
    restore(next)
  }
  async function clearAll(): Promise<void> {
    if (
      empty ||
      !(await ui.confirm(t('glyphPad.clear'), t('glyphPad.clearDrawingHint'), t('glyphPad.clear')))
    )
      return
    remember()
    strokes = []
    contours = []
    clearSelection()
  }

  // ───── 从字体载入 ─────
  const canLoad = $derived(!!fontData && [...char].length === 1)
  /** 把内嵌字体里这个字换进来；auto 是打开时自动载入（不进撤销、字体里没有也不提示） */
  function loadFromFont(auto = false): void {
    if (!fontData) return
    try {
      const d = drawingFromFont(fontData, char)
      if (!d) {
        if (!auto) msg = t('glyphPad.fontNoChar')
        return
      }
      if (!auto) remember()
      strokes = []
      contours = d.contours ?? []
      advance = d.advance
      clearSelection()
      msg = auto ? t('glyphPad.fontLoadedAuto') : ''
    } catch (e) {
      msg = t('glyphPad.fontError', { err: e instanceof Error ? e.message : String(e) })
    }
  }

  // ───── 视图：缩放、平移 ─────
  let svg = $state<SVGSVGElement | null>(null)
  let zoom = $state(1)
  /** 视图中心（SVG 坐标，y 向下）；null 是默认居中 */
  let center = $state<Pt | null>(null)
  const top = GUIDES.ascender + MARGIN
  const baseW = $derived(advance + MARGIN * 2)
  const baseH = GUIDES.ascender - GUIDES.descender + MARGIN * 2
  const viewCenter = $derived<Pt>(center ?? [-MARGIN + baseW / 2, -top + baseH / 2])
  const viewBox = $derived(
    `${viewCenter[0] - baseW / zoom / 2} ${viewCenter[1] - baseH / zoom / 2} ${baseW / zoom} ${baseH / zoom}`
  )
  /** 一个屏幕像素合多少字体单位（手柄大小、命中范围、防抖绳长都按它算） */
  let upp = $state(1.4)
  const gridStep = $derived(editor.step * Math.max(1, Math.ceil((12 * upp) / editor.step)))
  function measure(): void {
    const m = svg?.getScreenCTM()
    if (m && m.a) upp = 1 / m.a
  }
  $effect(() => {
    void viewBox
    const id = requestAnimationFrame(measure)
    return () => cancelAnimationFrame(id)
  })
  /** 屏幕坐标 → SVG 坐标（y 向下） */
  function svgPoint(x: number, y: number): Pt {
    const m = svg?.getScreenCTM()
    if (!m) return [0, 0]
    const p = new DOMPoint(x, y).matrixTransform(m.inverse())
    return [p.x, p.y]
  }
  /** 屏幕坐标 → 字体坐标（y 向上，保留一位小数） */
  function toFont(e: { clientX: number; clientY: number }): Pt {
    const [x, y] = svgPoint(e.clientX, e.clientY)
    return [Math.round(x * 10) / 10, Math.round(-y * 10) / 10]
  }
  function editPoint(e: PointerEvent): Pt {
    return snapEditorPoint(toFont(e), editor, e.altKey)
  }
  function onWheel(e: WheelEvent): void {
    e.preventDefault()
    if (drag?.kind === 'erase' || drag?.kind === 'trace') return
    const p = svgPoint(e.clientX, e.clientY)
    const next = Math.max(0.25, Math.min(12, zoom * Math.exp(-e.deltaY * 0.0015)))
    const k = zoom / next
    // 指针下的那一点缩放前后不动
    center = [p[0] + (viewCenter[0] - p[0]) * k, p[1] + (viewCenter[1] - p[1]) * k]
    zoom = next
  }
  function resetView(): void {
    zoom = 1
    center = null
  }

  // ───── 选择 ─────
  let selS = $state<number[]>([])
  let selC = $state<number[]>([])
  const hasSel = $derived(selS.length + selC.length > 0)
  /** 轮廓展平后的多边形：命中、框选、外框都用它 */
  const polys = $derived(contours.map((c) => flattenContour(c)))
  /** 操作对象：选了就是选中的，没选就是整个字 */
  const target = $derived<Idx>(
    hasSel ? { s: selS, c: selC } : { s: strokes.map((_, i) => i), c: contours.map((_, i) => i) }
  )
  const boxOf = (idx: Idx, withWidth = true): Box | null =>
    unionBox([
      ...idx.s.map((i) => (strokes[i] ? strokeBox(strokes[i], withWidth) : null)),
      ...idx.c.map((i) => (polys[i] ? polyBox(polys[i]) : null))
    ])
  const selBox = $derived(hasSel ? boxOf({ s: selS, c: selC }) : null)
  const targetBox = $derived(boxOf(target))
  const targetGeom = $derived(boxOf(target, false))
  const inBox = (p: Pt, b: Box | null): boolean =>
    !!b && p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1

  /** 点到了哪个对象：笔画在上面先看；轮廓先看贴着边的，再看包住这一点的里面最小的那个 */
  function hitItem(p: Pt): { kind: 's' | 'c'; i: number } | null {
    const tol = 12 * upp
    for (let i = strokes.length - 1; i >= 0; i--)
      if (strokeDist(p, strokes[i]) <= strokes[i].width / 2 + tol) return { kind: 's', i }
    let best = -1
    let bestDist = tol
    for (let i = polys.length - 1; i >= 0; i--) {
      const d = polygonEdgeDist(p, polys[i])
      if (d <= bestDist) {
        best = i
        bestDist = d
      }
    }
    if (best >= 0) return { kind: 'c', i: best }
    let bestArea = Infinity
    for (let i = polys.length - 1; i >= 0; i--) {
      if (!pointInPolygon(p, polys[i])) continue
      const a = Math.abs(signedArea(polys[i]))
      if (a < bestArea) {
        best = i
        bestArea = a
      }
    }
    return best >= 0 ? { kind: 'c', i: best } : null
  }

  /** 从 base 出发，把 idx 里的对象过一遍 f（翻转时轮廓绕向再反回来） */
  function mapped(base: Snap, idx: Idx, f: PointMap, mirrors = false): void {
    strokes = base.strokes.map((s, i) => (idx.s.includes(i) ? mapStroke(s, f) : s))
    contours = base.contours.map((c, i) =>
      idx.c.includes(i) ? transformContour(c, f, mirrors) : c
    )
  }

  // ───── 节点 ─────
  let nodeTarget = $state<{ kind: 's' | 'c'; i: number } | null>(null)
  let selNode = $state<NodeRef | null>(null)
  const selectedNodeMode = $derived(
    selNode
      ? selNode.kind === 's'
        ? strokeNodes(strokes[selNode.i])[selNode.pt]?.smooth
        : contourNodeSmooth(contours[selNode.i], selNode.cmd)
      : false
  )
  /** 命令里第 slot 个点的坐标在数组里的位置 */
  function slotAt(cmd: PathCmd, slot: number): [number, number] | null {
    if (cmd[0] === 'M' || cmd[0] === 'L') return slot === 0 ? [1, 2] : null
    if (cmd[0] === 'Q') return slot === 0 ? [3, 4] : slot === 1 ? [1, 2] : null
    if (cmd[0] === 'C')
      return slot === 0 ? [5, 6] : slot === 1 ? [1, 2] : slot === 2 ? [3, 4] : null
    return null
  }
  const num = (cmd: PathCmd, k: number): number => (cmd as (string | number)[])[k] as number
  interface NodeView {
    ref: NodeRef
    x: number
    y: number
    on: boolean
    /** 控制点连向的 on-curve 点 */
    links: Pt[]
  }
  const nodes = $derived.by<NodeView[]>(() => {
    const nt = nodeTarget
    if (tool !== 'node' || !nt) return []
    const out: NodeView[] = []
    if (nt.kind === 's') {
      const s = strokes[nt.i]
      if (!s) return []
      const ns = strokeNodes(s)
      ns.forEach((node, pt) => {
        out.push({
          ref: { kind: 's', i: nt.i, pt },
          x: node.point[0],
          y: node.point[1],
          on: true,
          links: []
        })
        for (const handle of ['in', 'out'] as const) {
          const p = node[handle]
          if (
            Math.hypot(p[0] - node.point[0], p[1] - node.point[1]) > 0.001 &&
            ((handle === 'in' && pt > 0) || (handle === 'out' && pt < ns.length - 1))
          )
            out.push({
              ref: { kind: 's', i: nt.i, pt, handle },
              x: p[0],
              y: p[1],
              on: false,
              links: [node.point]
            })
        }
      })
      return out
    }
    const c = contours[nt.i]
    if (!c) return []
    let prev: Pt = [0, 0]
    c.cmds.forEach((cmd, k) => {
      const ref = (slot: number): NodeRef => ({ kind: 'c', i: nt.i, cmd: k, slot })
      if (cmd[0] === 'M' || cmd[0] === 'L') {
        out.push({ ref: ref(0), x: cmd[1], y: cmd[2], on: true, links: [] })
        prev = [cmd[1], cmd[2]]
      } else if (cmd[0] === 'Q') {
        const end: Pt = [cmd[3], cmd[4]]
        out.push({ ref: ref(1), x: cmd[1], y: cmd[2], on: false, links: [prev, end] })
        out.push({ ref: ref(0), x: end[0], y: end[1], on: true, links: [] })
        prev = end
      } else if (cmd[0] === 'C') {
        const end: Pt = [cmd[5], cmd[6]]
        out.push({ ref: ref(1), x: cmd[1], y: cmd[2], on: false, links: [prev] })
        out.push({ ref: ref(2), x: cmd[3], y: cmd[4], on: false, links: [end] })
        out.push({ ref: ref(0), x: end[0], y: end[1], on: true, links: [] })
        prev = end
      }
    })
    return out
  })
  function sameRef(a: NodeRef | null, b: NodeRef): boolean {
    if (!a || a.kind !== b.kind || a.i !== b.i) return false
    if (a.kind === 's' && b.kind === 's') return a.pt === b.pt && a.handle === b.handle
    if (a.kind === 'c' && b.kind === 'c') return a.cmd === b.cmd && a.slot === b.slot
    return false
  }
  function hitNode(p: Pt): NodeRef | null {
    let best: NodeRef | null = null
    let bestDist = 9 * upp
    for (const n of nodes) {
      const d = Math.hypot(p[0] - n.x, p[1] - n.y)
      if (d <= bestDist) {
        best = n.ref
        bestDist = d
      }
    }
    return best
  }
  /**
   * 拖一个节点时跟着动的坐标：节点本身；拖的是三次曲线接头上的 on-curve 点，两边挨着它的控制点一起动；
   * 起点和闭合回来的末点重合时两个一起动。
   */
  function dragNode(base: Snap, ref: NodeRef, dx: number, dy: number): void {
    if (ref.kind === 's') {
      const node = strokeNodes(base.strokes[ref.i])[ref.pt],
        point = ref.handle ? node[ref.handle] : node.point
      strokes = base.strokes.map((s, i) =>
        i === ref.i ? moveStrokeNode(s, ref.pt, [point[0] + dx, point[1] + dy], ref.handle) : s
      )
      return
    }
    const c = base.contours[ref.i],
      cmd = c.cmds[ref.cmd],
      at = slotAt(cmd, ref.slot)
    if (!at) return
    contours = base.contours.map((c, i) =>
      i === ref.i
        ? moveContourNode(c, ref.cmd, ref.slot, [num(cmd, at[0]) + dx, num(cmd, at[1]) + dy])
        : c
    )
  }
  /** 删掉选中的节点：on-curve 点整段去掉（轮廓至少留 3 个点），控制点去掉就把曲线降一级 */
  function deleteNode(ref: NodeRef): void {
    if (ref.kind === 's') {
      const s = strokes[ref.i]
      if (!s) return
      if (ref.handle) {
        const ns = strokeNodes(s).map((node, i) =>
          i === ref.pt ? { ...node, [ref.handle!]: [...node.point] as Pt, smooth: false } : node
        )
        remember()
        strokes = strokes.map((x, i) => (i === ref.i ? strokeWithNodes(x, ns) : x))
        selNode = null
        return
      }
      remember()
      if (strokeNodes(s).length <= 2) {
        strokes = strokes.filter((_, i) => i !== ref.i)
        nodeTarget = null
      } else strokes = strokes.map((x, i) => (i === ref.i ? deleteStrokeNode(x, ref.pt) : x))
      selNode = null
      return
    }
    const c = contours[ref.i]
    if (!c?.cmds[ref.cmd]) return
    if (ref.slot === 0) {
      const next = deleteContourNode(c, ref.cmd)
      if (next !== c) {
        remember()
        contours = contours.map((x, i) => (i === ref.i ? next : x))
        selNode = null
      }
      return
    }
    const cmds = c.cmds.map((x) => [...x] as PathCmd)
    const cmd = cmds[ref.cmd]
    if (cmd[0] === 'Q') cmds[ref.cmd] = ['L', cmd[3], cmd[4]]
    else if (cmd[0] === 'C')
      cmds[ref.cmd] =
        ref.slot === 1
          ? ['Q', cmd[3], cmd[4], cmd[5], cmd[6]]
          : ['Q', cmd[1], cmd[2], cmd[5], cmd[6]]
    remember()
    contours = contours.map((x, i) =>
      i === ref.i
        ? { ...x, cmds, smooth: x.smooth?.filter((k) => k !== ref.cmd && k !== ref.cmd - 1) }
        : x
    )
    selNode = null
  }

  // ───── 指针 ─────
  type Drag =
    | { kind: 'pen' }
    | { kind: 'bezier'; index: number }
    | { kind: 'shape'; a: Pt; b: Pt; shift: boolean }
    | { kind: 'band'; a: Pt; b: Pt; keep: Idx }
    | { kind: 'move'; from: Pt; base: Snap; idx: Idx }
    | { kind: 'scale'; base: Snap; idx: Idx; ink: Box; geom: Box }
    | { kind: 'node'; from: Pt; point: Pt; base: Snap; ref: NodeRef }
    | {
        kind: 'trace'
        pointerId: number
        handle: TraceHandle
        from: Pt
        initial: TracePose
        home: TraceFrame
      }
    | { kind: 'advance' }
    | { kind: 'pan'; from: Pt; center: Pt }
    | {
        kind: 'erase'
        pointerId: number
        points: Pt[]
        radius: number
        bounds: { x: number; y: number; width: number; height: number }
      }
  let drag = $state.raw<Drag | null>(null)

  // 画笔：正在画的这一笔、指针位置、笔尖位置、防抖器
  let current = $state<Stroke | null>(null)
  let pointer = $state<Pt>([0, 0])
  let ink = $state<Pt>([0, 0])
  let stab: ReturnType<typeof createStabilizer> | null = null
  /** 防抖绳长（画的时候显示那个圈） */
  let ropeRadius = $state(0)
  let raf = 0
  function feed(p: Pt): void {
    if (!stab || !current) return
    const q = stab.push(p)
    if (!q) return
    ink = [q[0], q[1]]
    const last = current.points[current.points.length - 1]
    if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= Math.max(0.8, upp * 0.8))
      current.points.push([q[0], q[1]])
  }
  // 指针停着不动时笔尖也要每帧往指针那边收
  function tick(): void {
    if (drag?.kind !== 'pen') return
    feed(pointer)
    raf = requestAnimationFrame(tick)
  }

  function appendErasePoint(d: Extract<Drag, { kind: 'erase' }>, p: Pt): void {
    const last = d.points[d.points.length - 1]
    if (p[0] === last[0] && p[1] === last[1]) return
    d.points.push(p)
    // 给实时遮罩追加新点，避免每次移动都重建整条路径。
    if (eraserTrail && svg) {
      const svgPoint = svg.createSVGPoint()
      svgPoint.x = p[0]
      svgPoint.y = -p[1]
      eraserTrail.points.appendItem(svgPoint)
    }
  }
  function finishErase(d: Extract<Drag, { kind: 'erase' }>): void {
    const before = snap()
    try {
      const after = eraseDrawing(before, d.points, d.radius)
      if (after === before) return
      pushHistory(before)
      strokes = after.strokes
      contours = after.contours ?? []
      clearSelection()
    } catch {
      msg = t('glyphPad.eraseFailed')
    }
  }

  /**
   * 不让浏览器把按下拖动当成「拖拽」：一旦开了原生拖拽，光标变成禁止符号、
   * 指针事件被 pointercancel 掐断，笔就断在半路。
   */
  function noDrag(e: Event): boolean {
    e.preventDefault()
    return false
  }
  /**
   * 指针一律捕获到 <svg> 本身：捕获在子元素上的话，拖到元素外面事件就跟着走了，
   * 笔画会断在半路；捕获在 svg 上，指针跑出画布照样一路画到松手。
   */
  function grab(e: PointerEvent): void {
    try {
      svg?.setPointerCapture(e.pointerId)
    } catch {
      // 指针已经没了（比如被浏览器取消），忽略
    }
  }

  function down(e: PointerEvent): void {
    if (drag?.kind === 'erase' || drag?.kind === 'trace' || (tool === 'erase' && !e.isPrimary))
      return
    measure()
    if (e.button === 1) {
      e.preventDefault()
      grab(e)
      drag = { kind: 'pan', from: [e.clientX, e.clientY], center: [...viewCenter] }
      return
    }
    if (e.button !== 0) return
    if (editingTrace) {
      if (!traceHome || drag || !e.isPrimary || !(e.target instanceof Element)) return
      const handle = e.target.closest<SVGElement>('[data-trace-handle]')?.dataset.traceHandle as
        TraceHandle | undefined
      const mode = handle ?? (e.target.closest('[data-trace-transform-box]') ? 'move' : null)
      if (!mode) return
      e.preventDefault()
      ;(svg?.closest('[role="dialog"]') as HTMLElement | null)?.focus({ preventScroll: true })
      grab(e)
      drag = {
        kind: 'trace',
        pointerId: e.pointerId,
        handle: mode,
        from: svgPoint(e.clientX, e.clientY),
        initial: tracePose,
        home: traceHome
      }
      return
    }
    const p = tool === 'erase' ? toFont(e) : editPoint(e)
    msg = ''
    grab(e)
    if (tool === 'bezier') {
      const index = curveNodes.length
      curveNodes = [...curveNodes, { point: p, handle: p }]
      drag = { kind: 'bezier', index }
    } else if (tool === 'pen') {
      pointer = p
      ink = p
      stab = createStabilizer(strength, p, upp)
      ropeRadius = stab.radius
      current = { width, points: [p] }
      drag = { kind: 'pen' }
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(tick)
    } else if (tool === 'shape') {
      drag = { kind: 'shape', a: p, b: p, shift: e.shiftKey }
    } else if (tool === 'erase') {
      eraserCursor = p
      if (!strokes.length && !contours.length) return
      // getBBox 不含笔画粗细；遮罩应完整盖住真实墨迹，字身框以外的部分也算。
      const box = inkLayer.getBBox()
      const pad = strokes.reduce((maximum, s) => Math.max(maximum, s.width / 2), 0) + 2
      drag = {
        kind: 'erase',
        pointerId: e.pointerId,
        points: [p],
        radius: eraserSize / 2,
        bounds: {
          x: box.x - pad,
          y: box.y - pad,
          width: box.width + 2 * pad,
          height: box.height + 2 * pad
        }
      }
    } else if (tool === 'node') {
      const raw = toFont(e)
      const n = hitNode(raw)
      if (n) {
        selNode = n
        pending = snap()
        const node = nodes.find((v) => sameRef(n, v.ref))!
        drag = { kind: 'node', from: raw, point: [node.x, node.y], base: snap(), ref: n }
        return
      }
      nodeTarget = hitItem(raw)
      selNode = null
    } else {
      const hit = hitItem(p)
      if (hit) {
        const list = hit.kind === 's' ? selS : selC
        const on = list.includes(hit.i)
        if (e.shiftKey) {
          const next = on ? list.filter((x) => x !== hit.i) : [...list, hit.i]
          if (hit.kind === 's') selS = next
          else selC = next
        } else if (!on) {
          selS = hit.kind === 's' ? [hit.i] : []
          selC = hit.kind === 'c' ? [hit.i] : []
        }
      } else if (!(hasSel && inBox(p, selBox))) {
        drag = {
          kind: 'band',
          a: p,
          b: p,
          keep: e.shiftKey ? { s: [...selS], c: [...selC] } : { s: [], c: [] }
        }
        if (!e.shiftKey) {
          selS = []
          selC = []
        }
        return
      }
      if (!hasSel) return
      pending = snap()
      drag = { kind: 'move', from: p, base: snap(), idx: { s: [...selS], c: [...selC] } }
    }
  }
  function startScale(e: PointerEvent): void {
    if (editingTrace) return
    e.stopPropagation()
    if (e.button !== 0 || !selBox) return
    const geom = boxOf({ s: selS, c: selC }, false)
    if (!geom) return
    grab(e)
    pending = snap()
    drag = {
      kind: 'scale',
      base: snap(),
      idx: { s: [...selS], c: [...selC] },
      ink: { ...selBox },
      geom
    }
  }
  function startAdvance(e: PointerEvent): void {
    if (editingTrace) return
    if (tool === 'erase') return
    e.stopPropagation()
    if (e.button !== 0) return
    grab(e)
    pending = snap()
    drag = { kind: 'advance' }
  }

  function move(e: PointerEvent): void {
    const d = drag
    if (d?.kind === 'erase' && d.pointerId !== e.pointerId) return
    if (d?.kind === 'trace') {
      if (d.pointerId === e.pointerId)
        tracePose = dragTrace(
          d.home,
          d.initial,
          d.handle,
          d.from,
          svgPoint(e.clientX, e.clientY),
          traceLocked || e.shiftKey
        )
      return
    }
    if (!editingTrace && tool === 'erase' && !d) {
      eraserCursor = toFont(e)
      return
    }
    if (!d) return
    if (d.kind === 'pan') {
      center = [
        d.center[0] - (e.clientX - d.from[0]) * upp,
        d.center[1] - (e.clientY - d.from[1]) * upp
      ]
      return
    }
    const p = d.kind === 'erase' ? toFont(e) : editPoint(e)
    if (d.kind === 'bezier') {
      curveNodes = curveNodes.map((n, i) => (i === d.index ? { ...n, handle: p } : n))
    } else if (d.kind === 'pen') {
      // 回报率高的笔一帧里有好几个点，一个个喂给防抖器
      const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
      for (const ev of evs.length ? evs : [e]) {
        pointer = snapEditorPoint(toFont(ev), editor, e.altKey)
        feed(pointer)
      }
    } else if (d.kind === 'advance') {
      const next = Math.max(100, Math.min(3000, Math.round(p[0] / 10) * 10))
      if (next !== advance) {
        changed()
        advance = next
      }
    } else if (d.kind === 'shape') {
      drag = { ...d, b: p, shift: e.shiftKey }
    } else if (d.kind === 'band') {
      drag = { ...d, b: p }
    } else if (d.kind === 'move') {
      const dx = p[0] - d.from[0]
      const dy = p[1] - d.from[1]
      if (!dx && !dy) return
      changed()
      mapped(d.base, d.idx, translate(dx, dy))
    } else if (d.kind === 'scale') {
      const gw = d.geom.x1 - d.geom.x0
      const gh = d.geom.y1 - d.geom.y0
      // 右上角拖到 p：左下角不动，笔画粗细不跟着缩（外框比几何框多出来的那圈是笔画粗细）
      let sx = gw > 0 ? Math.max(0.02, (p[0] - d.ink.x0 - (d.ink.x1 - d.ink.x0 - gw)) / gw) : 1
      let sy = gh > 0 ? Math.max(0.02, (p[1] - d.ink.y0 - (d.ink.y1 - d.ink.y0 - gh)) / gh) : 1
      if (e.shiftKey) {
        const k = gw <= 0 ? sy : gh <= 0 ? sx : Math.max(sx, sy)
        sx = gw > 0 ? k : 1
        sy = gh > 0 ? k : 1
      }
      changed()
      mapped(d.base, d.idx, scaleAbout(d.geom.x0, d.geom.y0, sx, sy))
    } else if (d.kind === 'node') {
      const raw = toFont(e)
      const next = snapEditorPoint(
        [d.point[0] + raw[0] - d.from[0], d.point[1] + raw[1] - d.from[1]],
        editor,
        e.altKey
      )
      const dx = next[0] - d.point[0]
      const dy = next[1] - d.point[1]
      if (!dx && !dy) return
      changed()
      dragNode(d.base, d.ref, dx, dy)
    } else if (d.kind === 'erase' && e.buttons & 1) {
      for (const sample of e.getCoalescedEvents?.() ?? []) appendErasePoint(d, toFont(sample))
      appendErasePoint(d, p)
      eraserCursor = p
    }
  }

  /** 形状工具拉出来的东西：矩形、椭圆、多边形是轮廓，直线是一笔 */
  function shapeOf(
    a: Pt,
    b: Pt,
    shift: boolean
  ): { contour?: GlyphContour; stroke?: Stroke } | null {
    const r = (v: number): number => Math.round(v * 10) / 10
    let dx = b[0] - a[0]
    let dy = b[1] - a[1]
    if (shapeKind === 'line') {
      if (shift) {
        const len = Math.hypot(dx, dy)
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
        dx = len * Math.cos(ang)
        dy = len * Math.sin(ang)
      }
      if (Math.hypot(dx, dy) < 4) return null
      return { stroke: { width, points: [a, [r(a[0] + dx), r(a[1] + dy)]] } }
    }
    if (shift) {
      const s = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * s
      dy = Math.sign(dy || 1) * s
    }
    if (Math.abs(dx) < 4 || Math.abs(dy) < 4) return null
    const x0 = Math.min(a[0], a[0] + dx)
    const y0 = Math.min(a[1], a[1] + dy)
    const w = Math.abs(dx)
    const h = Math.abs(dy)
    const c =
      shapeKind === 'rect'
        ? rectContour(x0, y0, x0 + w, y0 + h)
        : shapeKind === 'ellipse'
          ? ellipseContour(x0 + w / 2, y0 + h / 2, w / 2, h / 2)
          : polygonContour(x0 + w / 2, y0 + h / 2, w / 2, h / 2, sides)
    return { contour: roundContour(c) }
  }
  const shapePreview = $derived(drag?.kind === 'shape' ? shapeOf(drag.a, drag.b, drag.shift) : null)

  function up(e: PointerEvent): void {
    const d = drag
    if (d?.kind === 'trace') {
      if (d.pointerId !== e.pointerId) return
      if (e.type === 'pointerup') {
        tracePose = dragTrace(
          d.home,
          d.initial,
          d.handle,
          d.from,
          svgPoint(e.clientX, e.clientY),
          traceLocked || e.shiftKey
        )
        recordTrace(d.initial)
      } else tracePose = d.initial
      drag = null
      return
    }
    if (d?.kind === 'erase' && d.pointerId !== e.pointerId) return
    drag = null
    pending = null
    if (!d) return
    if (d.kind === 'erase') {
      // 系统取消指针时只收起预览；正常抬起时才把整次擦除作为一次修改提交。
      if (e.type === 'pointerup') {
        appendErasePoint(d, toFont(e))
        finishErase(d)
      }
      if (e.pointerType !== 'mouse') eraserCursor = null
    } else if (d.kind === 'pen' && current && stab) {
      cancelAnimationFrame(raf)
      // 抬笔：笔尖收绳追到指针，再平滑、抽稀
      for (const q of stab.finish(pointer)) current.points.push(q)
      let done = finishStroke($state.snapshot(current.points) as Pt[], strength).map((p) =>
        snapEditorPoint(p, editor, e.altKey)
      )
      const [x0, y0] = done[0]
      if (done.every((q) => Math.hypot(q[0] - x0, q[1] - y0) < 1)) done = [done[0]]
      remember()
      strokes = [...strokes, { width: current.width, points: done }]
      current = null
      stab = null
    } else if (d.kind === 'shape') {
      const sh = shapeOf(d.a, d.b, d.shift)
      if (!sh) return
      remember()
      if (sh.contour) contours = [...contours, sh.contour]
      if (sh.stroke) strokes = [...strokes, sh.stroke]
    } else if (d.kind === 'band') {
      const x0 = Math.min(d.a[0], d.b[0])
      const x1 = Math.max(d.a[0], d.b[0])
      const y0 = Math.min(d.a[1], d.b[1])
      const y1 = Math.max(d.a[1], d.b[1])
      // 笔画真正经过框里才算框住（只看外接矩形的话，框一小段横也会把整个大斜笔选上）；轮廓有点落在框里就算
      const inside = (x: number, y: number): boolean => x >= x0 && x <= x1 && y >= y0 && y <= y1
      const crosses = (s: Stroke): boolean => {
        if (s.points.length === 1) return inside(s.points[0][0], s.points[0][1])
        for (let j = 0; j + 1 < s.points.length; j++) {
          const [ax, ay] = s.points[j]
          const [bx, by] = s.points[j + 1]
          const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 8))
          for (let k = 0; k <= n; k++)
            if (inside(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)) return true
        }
        return false
      }
      const s = strokes.map((st, i) => (crosses(st) ? i : -1)).filter((i) => i >= 0)
      const c = polys
        .map((poly, i) => (poly.some((q) => inside(q[0], q[1])) ? i : -1))
        .filter((i) => i >= 0)
      selS = [...new Set([...d.keep.s, ...s])]
      selC = [...new Set([...d.keep.c, ...c])]
    }
  }

  // ───── 对选中的（没选就是整个字）的操作 ─────
  /** 改宽或高：左下角不动；笔画粗细不跟着缩，所以按几何框算比例 */
  function setSize(axis: 'w' | 'h', value: number): void {
    const inkBox = targetBox
    const geom = targetGeom
    if (!inkBox || !geom || !(value > 0)) return
    const inkSize = axis === 'w' ? inkBox.x1 - inkBox.x0 : inkBox.y1 - inkBox.y0
    const geomSize = axis === 'w' ? geom.x1 - geom.x0 : geom.y1 - geom.y0
    const pad = inkSize - geomSize
    if (geomSize <= 0 || value <= pad) return
    const k = (value - pad) / geomSize
    const otherSize = axis === 'w' ? geom.y1 - geom.y0 : geom.x1 - geom.x0
    const both = lockRatio && otherSize > 0
    remember()
    mapped(
      snap(),
      target,
      scaleAbout(geom.x0, geom.y0, axis === 'w' || both ? k : 1, axis === 'h' || both ? k : 1)
    )
  }
  function flip(horizontal: boolean): void {
    const g = targetGeom
    if (!g) return
    remember()
    mapped(
      snap(),
      target,
      scaleAbout((g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2, horizontal ? -1 : 1, horizontal ? 1 : -1),
      true
    )
  }
  function reverseDir(): void {
    const idx = target
    if (!idx.s.length && !idx.c.length) return
    remember()
    strokes = strokes.map((s, i) =>
      idx.s.includes(i)
        ? {
            ...s,
            points: [...s.points].reverse(),
            ...(s.nodes
              ? { nodes: [...s.nodes].reverse().map((n) => ({ ...n, in: n.out, out: n.in })) }
              : {})
          }
        : s
    )
    contours = contours.map((c, i) => (idx.c.includes(i) ? reverseContour(c) : c))
  }
  /** 勾线：轮廓换成沿边一圈的笔画（画笔的粗细），字变成空心的 */
  function outline(): void {
    const idx = target
    if (!idx.c.length) return
    const wasSel = hasSel
    remember()
    const added = idx.c
      .map((i) => contourOutline(contours[i]))
      .filter((line) => line.length > 1)
      .map((points) => ({ width, points }))
    const base = strokes.length
    strokes = [...strokes, ...added]
    contours = contours.filter((_, i) => !idx.c.includes(i))
    clearSelection()
    if (wasSel) selS = added.map((_, k) => base + k)
  }
  /** 一键加粗：每边加粗 boldAmount。笔画直接加粗细；轮廓沿边描一圈两倍粗的笔画，外边往外长、洞往里缩 */
  function bold(): void {
    const idx = target
    const a = Math.max(1, Number(boldAmount) || 0)
    if (!idx.s.length && !idx.c.length) return
    const wasSel = hasSel
    remember()
    const grown = strokes.map((s, i) => (idx.s.includes(i) ? { ...s, width: s.width + a * 2 } : s))
    const added = idx.c
      .map((i) => contourOutline(contours[i]))
      .filter((line) => line.length > 1)
      .map((points) => ({ width: a * 2, points }))
    strokes = [...grown, ...added]
    if (wasSel) selS = [...selS, ...added.map((_, k) => grown.length + k)]
  }
  function duplicate(): void {
    if (!hasSel) return
    remember()
    const f = translate(40, -40)
    const ns = selS.map((i) => mapStroke(strokes[i], f))
    const nc = selC.map((i) => transformContour(contours[i], f, false))
    const s0 = strokes.length
    const c0 = contours.length
    strokes = [...strokes, ...ns]
    contours = [...contours, ...nc]
    selS = ns.map((_, k) => s0 + k)
    selC = nc.map((_, k) => c0 + k)
  }
  function deleteSel(): void {
    if (!hasSel) return
    remember()
    strokes = strokes.filter((_, i) => !selS.includes(i))
    contours = contours.filter((_, i) => !selC.includes(i))
    clearSelection()
  }
  function nudge(dx: number, dy: number): void {
    remember()
    mapped(snap(), { s: selS, c: selC }, translate(dx, dy))
  }

  function onKey(e: KeyboardEvent): void {
    if (ui.confirmReq) return
    // 锚定浮层挂在 body 下，优先让它处理 Escape、Tab 和文本编辑快捷键。
    if (
      Array.from(document.querySelectorAll<HTMLElement>('[data-glyph-popover]')).some(
        (el) => el.dataset.glyphPopoverOwner === gridId
      )
    )
      return
    if (e.key === 'Tab') {
      const dialog = svg?.closest('[role="dialog"]')
      const focusable = Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]'
        ) ?? []
      ).filter((el) => el.getClientRects().length)
      const at = focusable.indexOf(document.activeElement as HTMLElement)
      if (
        focusable.length &&
        ((e.shiftKey && at <= 0) || (!e.shiftKey && (at < 0 || at === focusable.length - 1)))
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        focusable[e.shiftKey ? focusable.length - 1 : 0].focus()
      }
      return
    }
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'))
      return
    const stop = (): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    if (editingTrace) {
      if (drag?.kind === 'trace') {
        if (e.key === 'Escape') {
          stop()
          tracePose = drag.initial
          drag = null
        }
        return
      }
      if (matchesShortcut('undo', e)) {
        stop()
        traceUndo()
      } else if (matchesShortcut('redo', e)) {
        stop()
        traceRedo()
      } else if (matchesShortcut('glyphSave', e)) {
        stop()
        if (!curveNodes.length) save()
      } else if (e.key.startsWith('Arrow')) {
        stop()
        const n = e.shiftKey ? 50 : 10
        changeTrace({
          ...tracePose,
          x: tracePose.x + (e.key === 'ArrowRight' ? n : e.key === 'ArrowLeft' ? -n : 0),
          y: tracePose.y + (e.key === 'ArrowUp' ? n : e.key === 'ArrowDown' ? -n : 0)
        })
      } else if (e.key === 'Escape') {
        stop()
        editingTrace = false
      } else if (matchesShortcut('glyphDelete', e) || matchesShortcut('glyphSelectAll', e)) stop()
      return
    }
    if (drag?.kind === 'erase') {
      const command = e.ctrlKey || e.metaKey
      if (e.key === 'Escape' || matchesShortcut('undo', e)) {
        stop()
        drag = null
        eraserCursor = null
      } else if (command || ['Delete', 'Backspace'].includes(e.key)) {
        stop()
      }
      return
    }
    if (curveNodes.length && (e.key === 'Escape' || e.key === 'Enter')) {
      stop()
      if (e.key === 'Enter') finishCurve()
      else {
        curveNodes = []
        drag = null
      }
    } else if (matchesShortcut('glyphDelete', e)) {
      stop()
      if (tool === 'node' && selNode) deleteNode(selNode)
      else deleteSel()
    } else if (matchesShortcut('undo', e) && curveNodes.length) {
      stop()
      curveNodes = curveNodes.slice(0, -1)
    } else if (matchesShortcut('undo', e)) {
      stop()
      undo()
    } else if (matchesShortcut('redo', e)) {
      stop()
      redo()
    } else if (matchesShortcut('glyphSelectAll', e)) {
      stop()
      tool = 'select'
      selS = strokes.map((_, i) => i)
      selC = contours.map((_, i) => i)
    } else if (matchesShortcut('glyphSave', e)) {
      stop()
      if (!curveNodes.length) save()
    } else if (e.key.startsWith('Arrow') && hasSel) {
      stop()
      const step = e.shiftKey ? 50 : 10
      nudge(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowDown' ? -step : e.key === 'ArrowUp' ? step : 0
      )
    } else if (e.key === 'Escape') {
      stop()
      if (selNode || nodeTarget || hasSel) clearSelection()
      else oncancel()
    }
  }
  // 键盘在捕获阶段先接：Ctrl+Z 撤销的是画板里的东西，不能让它漏到整个项目的撤销上
  onMount(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(svg?.closest('[role="dialog"]') as HTMLElement | null)?.focus()
    window.addEventListener('keydown', onKey, true)
    // 还没画过、内嵌字体里有这个字：打开就把字体里的样子载进来
    if (!initial && canLoad) loadFromFont(true)
    measure()
    return () => {
      traceTicket++
      window.removeEventListener('keydown', onKey, true)
      cancelAnimationFrame(raf)
      if (opener?.isConnected) opener.focus()
    }
  })
  function save(): void {
    const r = (v: number): number => Math.round(v * 10) / 10
    const out: GlyphDrawing = {
      advance: Math.round(advance),
      strokes: strokes
        .filter((s) => s.points.length)
        .map((s) => ({
          ...s,
          ...(s.nodes ? { nodes: JSON.parse(JSON.stringify(s.nodes)) } : {}),
          width: r(s.width),
          points: s.points.map((p) => [r(p[0]), r(p[1])] as Pt)
        }))
    }
    const cs = ($state.snapshot(contours) as GlyphContour[])
      .filter((c) => c.cmds.length > 2)
      .map((c) => roundContour(c))
    if (cs.length) out.contours = cs
    onsave(out, partName.trim())
  }

  const pts = (s: Stroke): string => s.points.map((p) => `${p[0]},${-p[1]}`).join(' ')
  const allContours = $derived(contours.map(contourSvg).join(''))
  const guideLines = [
    { y: GUIDES.ascender, key: 'ascender' },
    { y: GUIDES.capHeight, key: 'capHeight' },
    { y: GUIDES.xHeight, key: 'xHeight' },
    { y: GUIDES.baseline, key: 'baseline' },
    { y: GUIDES.descender, key: 'descender' }
  ]
  const TOOLS: { id: Tool; icon: typeof PenLine }[] = [
    { id: 'pen', icon: PenLine },
    { id: 'bezier', icon: Spline },
    { id: 'shape', icon: Shapes },
    { id: 'select', icon: MousePointer2 },
    { id: 'node', icon: Spline },
    { id: 'erase', icon: Eraser }
  ]
  const SHAPES: { id: ShapeKind; icon: typeof PenLine }[] = [
    { id: 'rect', icon: Square },
    { id: 'ellipse', icon: Circle },
    { id: 'polygon', icon: Hexagon },
    { id: 'line', icon: Slash }
  ]
  const segments = $derived([
    { kind: 'L' as const, label: t('glyphEditor.segmentL') },
    { kind: 'Q' as const, label: t('glyphEditor.segmentQ') },
    { kind: 'C' as const, label: t('glyphEditor.segmentC') },
    { kind: 'split' as const, label: t('glyphEditor.segmentsplit') }
  ])
  const boxW = $derived(targetBox ? Math.round(targetBox.x1 - targetBox.x0) : 0)
  const boxH = $derived(targetBox ? Math.round(targetBox.y1 - targetBox.y0) : 0)
  const empty = $derived(!strokes.length && !contours.length)
  /** 手柄半边长（屏幕上约 7 像素） */
  const hs = $derived(7 * upp)
</script>

<div class="backdrop" role="presentation" onclick={oncancel}></div>
<div
  class="pad card"
  role="dialog"
  aria-modal="true"
  aria-label={title}
  tabindex="-1"
  ondragstart={noDrag}
>
  <div class="row head">
    <strong class="grow">{title}</strong>
    <input
      type="file"
      hidden
      accept={GLYPH_IMAGE_ACCEPT}
      bind:this={traceInput}
      data-glyph-trace-file
      onchange={loadTrace}
    />
    <button
      class="btn sm"
      data-glyph-trace-open
      disabled={!!drag}
      title={t('glyphPad.traceHint')}
      onclick={() => traceInput.click()}>{t('glyphPad.traceImage')}</button
    >
    {#if traceUrl}
      <label class="row small"
        ><input
          type="checkbox"
          data-glyph-trace-toggle
          disabled={!!drag}
          checked={showTrace}
          onchange={(e) => {
            showTrace = e.currentTarget.checked
            if (!showTrace) editingTrace = false
          }}
        />{t('glyphPad.showTrace')}</label
      >
    {/if}
    {#if traceUrl}
      <div class="seg" aria-label={t('glyphPad.traceLayer')}>
        <button
          class:active={!editingTrace}
          aria-pressed={!editingTrace}
          disabled={!!drag}
          data-glyph-edit-layer="ink"
          onclick={() => (editingTrace = false)}>{t('glyphPad.inkLayer')}</button
        >
        <button
          class:active={editingTrace}
          aria-pressed={editingTrace}
          disabled={!!drag || !showTrace}
          data-glyph-edit-layer="trace"
          onclick={() => (editingTrace = true)}>{t('glyphPad.traceLayer')}</button
        >
      </div>
    {/if}
    {#if traceError}<span class="small" role="alert">{traceError}</span>{/if}
    {#if canLoad && !editingTrace}
      <button class="btn sm" title={t('glyphPad.loadFontHint')} onclick={() => loadFromFont()}
        ><FileDown size={14} />{t('glyphPad.loadFont')}</button
      >
    {/if}
    {#if !editingTrace}<div class="seg">
        {#each TOOLS as tl (tl.id)}
          <button
            class:active={tool === tl.id}
            data-glyph-tool={tl.id}
            title={tl.id === 'bezier' ? t('glyphEditor.bezierHint') : t(`glyphPad.${tl.id}Hint`)}
            onclick={() => {
              tool = tl.id
              eraserCursor = null
              selNode = null
              curveNodes = []
            }}
            ><tl.icon size={14} />{tl.id === 'bezier'
              ? t('glyphEditor.bezier')
              : t(`glyphPad.${tl.id}`)}</button
          >
        {/each}
      </div>{/if}
  </div>
  <div class="row tools">
    {#if editingTrace}
      <GlyphTraceControls
        pose={tracePose}
        locked={traceLocked}
        disabled={!!drag}
        onset={(key, v) => changeTrace(traceField(tracePose, key, v, traceLocked))}
        onlock={(v) => (traceLocked = v)}
        onreset={() => changeTrace(defaultTracePose())}
      />
    {:else}
      {#if tool === 'shape'}
        <div class="seg">
          {#each SHAPES as sh (sh.id)}
            <button
              class:active={shapeKind === sh.id}
              title={t(`glyphPad.shapes.${sh.id}`)}
              onclick={() => (shapeKind = sh.id)}><sh.icon size={14} /></button
            >
          {/each}
        </div>
        {#if shapeKind === 'polygon'}
          <label class="row small"
            >{t('glyphPad.sides')}
            <input
              class="input sm num-in short"
              type="number"
              min="3"
              max="64"
              bind:value={sides}
            /></label
          >
        {/if}
      {/if}
      {#if tool === 'erase'}
        <label class="row small" title={t('glyphPad.eraseHint')}>
          {t('glyphPad.eraserDiameter')}
          <input
            data-eraser-size
            type="range"
            min="10"
            max="220"
            step="5"
            bind:value={eraserSize}
            use:rangeFill={eraserSize}
          />
          <span class="num">{eraserSize}</span>
        </label>
      {:else}
        <label class="row small" title={t('glyphPad.widthHint')}
          >{t('glyphPad.width')}
          <input
            data-pen-width
            type="range"
            min="10"
            max="220"
            step="5"
            bind:value={width}
            use:rangeFill={width}
          />
          <span class="num">{width}</span></label
        >
      {/if}
      {#if tool === 'pen'}
        <label class="row small" title={t('glyphPad.stabilizerHint')}
          >{t('glyphPad.stabilizer')}
          <input
            type="range"
            min="0"
            max="10"
            step="1"
            bind:value={strength}
            use:rangeFill={strength}
          />
          <span class="num">{strength}</span></label
        >
      {/if}
      <label class="row small"
        >{t('glyphPad.advance')}
        <input
          data-glyph-advance
          class="input sm num-in"
          type="number"
          min="100"
          max="3000"
          step="10"
          value={advance}
          onchange={(e) => {
            const v = Math.round(Number((e.currentTarget as HTMLInputElement).value))
            if (v >= 1 && v !== advance) {
              remember()
              advance = Math.min(3000, v)
            }
          }}
        /></label
      >
    {/if}
    <span class="grow"></span>
    <button
      class="btn ghost sm"
      title={t('glyphPad.zoomReset')}
      disabled={zoom === 1 && !center}
      onclick={resetView}><Scan size={14} />{Math.round(zoom * 100)}%</button
    >
    <button
      class="btn ghost sm"
      title={shortcutTitle('undo', t('glyphPad.undo'))}
      disabled={editingTrace && (!!drag || !tracePast.length)}
      data-trace-undo={editingTrace ? '' : undefined}
      onclick={() => (editingTrace ? traceUndo() : undo())}><Undo2 size={14} /></button
    >
    <button
      class="btn ghost sm"
      title={shortcutTitle('redo', t('glyphPad.redo'))}
      disabled={editingTrace && (!!drag || !traceFuture.length)}
      data-trace-redo={editingTrace ? '' : undefined}
      onclick={() => (editingTrace ? traceRedo() : redo())}><Redo2 size={14} /></button
    >
    {#if !editingTrace}<button
        class="btn ghost sm"
        data-glyph-clear-drawing
        disabled={empty}
        title={t('glyphPad.clearDrawingHint')}
        onclick={clearAll}><Trash2 size={14} />{t('glyphPad.clear')}</button
      >
    {/if}
  </div>
  {#if !editingTrace}<GlyphEditorPanel
      owner={gridId}
      settings={currentSettings()}
      onchange={changeEditor}
      {library}
      {onlibrary}
      {components}
      oninsert={insertComponent}
    />
    {#if tool === 'bezier'}
      <div class="row wrap small">
        <span class="grow muted">{t('glyphEditor.bezierHint')}</span>
        <button
          class="btn sm"
          data-finish-curve
          disabled={curveNodes.length < 2}
          onclick={finishCurve}>{t('glyphEditor.finishCurve')}</button
        >
        <button class="btn ghost sm" disabled={!curveNodes.length} onclick={() => (curveNodes = [])}
          >{t('common.cancel')}</button
        >
      </div>
    {:else if tool === 'node'}
      <div class="row wrap small">
        <span class="muted">{t('glyphEditor.segment')}</span>
        <button
          class="btn sm"
          data-node-mode="smooth"
          class:active={selectedNodeMode}
          disabled={!selNode || (selNode.kind === 'c' ? selNode.slot !== 0 : !!selNode.handle)}
          onclick={() => setNodeMode('smooth')}>{t('glyphEditor.smoothNode')}</button
        >
        <button
          class="btn sm"
          data-node-mode="corner"
          class:active={!!selNode && !selectedNodeMode}
          disabled={!selNode || (selNode.kind === 'c' ? selNode.slot !== 0 : !!selNode.handle)}
          onclick={() => setNodeMode('corner')}>{t('glyphEditor.cornerNode')}</button
        >
        <button
          class="btn sm"
          data-node-insert
          disabled={!selNode}
          onclick={insertNode}
          title={t('glyphEditor.insertNodeHint')}>{t('glyphEditor.insertNode')}</button
        >
        <button
          class="btn sm"
          data-node-delete
          disabled={!selNode}
          onclick={() => selNode && deleteNode(selNode)}>{t('glyphEditor.deleteNode')}</button
        >
        {#each segments as segment (segment.kind)}<button
            class="btn sm"
            disabled={selNode?.kind !== 'c' || selNode.cmd === 0}
            data-segment={segment.kind}
            onclick={() => editSegment(segment.kind)}>{segment.label}</button
          >{/each}
      </div>
    {/if}
    <div class="row actions">
      <span class="small muted target"
        >{hasSel
          ? t('glyphPad.selectedN', { n: selS.length + selC.length })
          : t('glyphPad.wholeGlyph')}</span
      >
      <label class="row small" title={t('glyphPad.sizeHint')}
        >{t('glyphPad.w')}
        <input
          class="input sm num-in"
          type="number"
          min="1"
          value={boxW}
          disabled={empty}
          onchange={(e) => setSize('w', Number((e.currentTarget as HTMLInputElement).value))}
        /></label
      >
      <button
        class="btn ghost sm icon"
        class:on={lockRatio}
        title={t('glyphPad.lockRatio')}
        onclick={() => (lockRatio = !lockRatio)}
        >{#if lockRatio}<Link2 size={14} />{:else}<Link2Off size={14} />{/if}</button
      >
      <label class="row small" title={t('glyphPad.sizeHint')}
        >{t('glyphPad.h')}
        <input
          class="input sm num-in"
          type="number"
          min="1"
          value={boxH}
          disabled={empty}
          onchange={(e) => setSize('h', Number((e.currentTarget as HTMLInputElement).value))}
        /></label
      >
      <button
        class="btn ghost sm"
        title={t('glyphPad.flipH')}
        disabled={empty}
        onclick={() => flip(true)}><FlipHorizontal2 size={14} /></button
      >
      <button
        class="btn ghost sm"
        title={t('glyphPad.flipV')}
        disabled={empty}
        onclick={() => flip(false)}><FlipVertical2 size={14} /></button
      >
      <button
        class="btn ghost sm"
        title={t('glyphPad.reverseHint')}
        disabled={empty}
        onclick={reverseDir}><Repeat2 size={14} />{t('glyphPad.reverse')}</button
      >
      <button
        class="btn ghost sm"
        title={t('glyphPad.outlineHint')}
        disabled={!target.c.length}
        onclick={outline}><SquareDashed size={14} />{t('glyphPad.outline')}</button
      >
      <span class="row bold-group">
        <button class="btn ghost sm" title={t('glyphPad.boldHint')} disabled={empty} onclick={bold}
          ><Bold size={14} />{t('glyphPad.bold')}</button
        >
        <input
          class="input sm num-in short"
          type="number"
          min="1"
          max="200"
          title={t('glyphPad.boldHint')}
          bind:value={boldAmount}
        />
      </span>
      <button
        class="btn ghost sm"
        title={t('glyphPad.duplicate')}
        disabled={!hasSel}
        onclick={duplicate}><Copy size={14} /></button
      >
      <button
        class="btn ghost sm"
        data-glyph-delete-selection
        title={t('glyphPad.delete')}
        disabled={!hasSel}
        onclick={deleteSel}><Trash2 size={14} />{t('glyphPad.delete')}</button
      >
    </div>{/if}
  <svg
    bind:this={svg}
    class="canvas"
    class:pen={!editingTrace && (tool === 'pen' || tool === 'bezier' || tool === 'shape')}
    class:erase={!editingTrace && tool === 'erase'}
    class:panning={drag?.kind === 'pan'}
    {viewBox}
    role="img"
    aria-label={title}
    onpointerdown={down}
    ondblclick={insertAt}
    onpointermove={move}
    onpointerleave={() => (eraserCursor = null)}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
    onwheel={onWheel}
    data-wheel-zoom
    onauxclick={(e) => e.preventDefault()}
    ondragstart={noDrag}
  >
    <defs>
      <pattern
        id={gridId}
        patternUnits="userSpaceOnUse"
        x={editor.originX}
        y={-editor.originY}
        width={gridStep}
        height={gridStep}
      >
        <path
          d={`M ${gridStep} 0 H 0 V ${gridStep}`}
          fill="none"
          stroke="var(--border)"
          stroke-width={upp}
        />
      </pattern>
    </defs>
    <!-- 字身框、参考线 -->
    <rect
      class="body"
      x="0"
      y={-GUIDES.ascender}
      width={advance}
      height={GUIDES.ascender - GUIDES.descender}
    />
    {#if traceUrl && showTrace && traceBox}
      <image
        data-glyph-trace-layer
        href={traceUrl}
        transform={traceTransform}
        x={-traceBox.width / 2}
        y={-traceBox.height / 2}
        width={traceBox.width}
        height={traceBox.height}
        preserveAspectRatio="none"
        opacity="0.32"
        pointer-events="none"
        aria-hidden="true"
      />
    {/if}
    {#if editor.showGrid}<rect
        data-glyph-grid
        x={-5000}
        y={-5000}
        width="10000"
        height="10000"
        fill={`url(#${gridId})`}
        pointer-events="none"
      />{/if}
    {#if editor.showGuides}
      {#each guideLines as g (g.key)}
        <line
          class="guide"
          class:base={g.key === 'baseline'}
          x1={-MARGIN * 6}
          x2={advance + MARGIN * 6}
          y1={-g.y}
          y2={-g.y}
          vector-effect="non-scaling-stroke"
        />
        <text class="guide-label" x={-MARGIN + 8} y={-g.y - 8}>{t(`glyphPad.guides.${g.key}`)}</text
        >
      {/each}
      {#each editor.guides as g (g.id)}
        <line
          data-custom-guide={g.id}
          class="custom-guide"
          x1={g.axis === 'x' ? g.position : -5000}
          x2={g.axis === 'x' ? g.position : 5000}
          y1={g.axis === 'y' ? -g.position : -5000}
          y2={g.axis === 'y' ? -g.position : 5000}
          vector-effect="non-scaling-stroke"
        />
        <text
          class="guide-label"
          x={g.axis === 'x' ? g.position + 8 : -MARGIN + 8}
          y={g.axis === 'y' ? -g.position - 8 : -top + 45}>{g.name || g.position}</text
        >
      {/each}
    {/if}
    {#if editor.showGrid || editor.snap}<g class="grid-origin" pointer-events="none"
        ><path
          d={`M ${editor.originX - 12 * upp} ${-editor.originY} h ${24 * upp} M ${editor.originX} ${-editor.originY - 12 * upp} v ${24 * upp}`}
          vector-effect="non-scaling-stroke"
        /></g
      >{/if}
    {#each [0, advance] as sx (sx)}
      <line
        class="side"
        x1={sx}
        x2={sx}
        y1={-top - MARGIN * 4}
        y2={-GUIDES.descender + MARGIN * 5}
        vector-effect="non-scaling-stroke"
      />
    {/each}
    <circle
      class="adv-handle"
      role="presentation"
      cx={advance}
      cy={-GUIDES.descender + MARGIN / 2}
      r={Math.max(10, 10 * upp)}
      onpointerdown={startAdvance}
    />
    {#if drag?.kind === 'erase'}
      <defs>
        <mask
          id={eraseMaskId}
          maskUnits="userSpaceOnUse"
          {...drag.bounds}
          style="mask-type:luminance"
        >
          <rect {...drag.bounds} fill="white" />
          <circle cx={drag.points[0][0]} cy={-drag.points[0][1]} r={drag.radius} fill="black" />
          <polyline
            bind:this={eraserTrail}
            points={drag.points.map(([x, y]) => `${x},${-y}`).join(' ')}
            stroke="black"
            fill="none"
            stroke-width={drag.radius * 2}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </mask>
      </defs>
    {/if}
    <g bind:this={inkLayer} mask={drag?.kind === 'erase' ? `url(#${eraseMaskId})` : undefined}>
      <!-- 轮廓：合成一条路径按非零规则填，内洞才是空的 -->
      {#if allContours}<path class="fill" d={allContours} />{/if}
      {#each editingTrace ? [] : selC as ci (ci)}
        {#if contours[ci]}<path
            class="c-sel"
            d={contourSvg(contours[ci])}
            vector-effect="non-scaling-stroke"
          />{/if}
      {/each}
      <!-- 笔画 -->
      {#each strokes as s, i (i)}
        {#if s.points.length === 1}
          <circle
            class="ink"
            class:sel={!editingTrace && selS.includes(i)}
            cx={s.points[0][0]}
            cy={-s.points[0][1]}
            r={s.width / 2}
          />
        {:else}
          <polyline
            class="stroke"
            class:sel={!editingTrace && selS.includes(i)}
            points={pts(s)}
            stroke-width={s.width}
          />
        {/if}
      {/each}
    </g>
    {#if current}
      {#if current.points.length === 1}
        <circle
          class="ink"
          cx={current.points[0][0]}
          cy={-current.points[0][1]}
          r={current.width / 2}
        />
      {:else}
        <polyline class="stroke" points={pts(current)} stroke-width={current.width} />
      {/if}
      {#if strength > 0}
        <!-- 防抖的绳子：指针那头一个圈（绳长），一根线拉着笔尖 -->
        <circle
          class="rope-ring"
          cx={pointer[0]}
          cy={-pointer[1]}
          r={Math.max(0.01, ropeRadius)}
          vector-effect="non-scaling-stroke"
        />
        <line
          class="rope"
          x1={ink[0]}
          y1={-ink[1]}
          x2={pointer[0]}
          y2={-pointer[1]}
          vector-effect="non-scaling-stroke"
        />
        <circle class="rope-tip" cx={ink[0]} cy={-ink[1]} r={3 * upp} />
      {/if}
    {/if}
    {#if shapePreview?.contour}
      <path
        class="preview"
        d={contourSvg(shapePreview.contour)}
        vector-effect="non-scaling-stroke"
      />
    {:else if shapePreview?.stroke}
      <polyline
        class="stroke ghosted"
        points={pts(shapePreview.stroke)}
        stroke-width={shapePreview.stroke.width}
      />
    {/if}
    {#if !editingTrace && selBox && tool === 'select'}
      <rect
        class="sel-box"
        x={selBox.x0}
        y={-selBox.y1}
        width={selBox.x1 - selBox.x0}
        height={selBox.y1 - selBox.y0}
        vector-effect="non-scaling-stroke"
      />
      <rect
        class="scale-handle"
        role="presentation"
        x={selBox.x1 - hs}
        y={-selBox.y1 - hs}
        width={hs * 2}
        height={hs * 2}
        vector-effect="non-scaling-stroke"
        onpointerdown={startScale}
      />
    {/if}
    {#if drag?.kind === 'band'}
      <rect
        class="band"
        x={Math.min(drag.a[0], drag.b[0])}
        y={-Math.max(drag.a[1], drag.b[1])}
        width={Math.abs(drag.b[0] - drag.a[0])}
        height={Math.abs(drag.b[1] - drag.a[1])}
        vector-effect="non-scaling-stroke"
      />
    {/if}
    <!-- 节点：on-curve 点是方块，控制点是小圆，细线连到它挨着的 on-curve 点 -->
    {#if !editingTrace && nodes.length}
      {#if nodeTarget?.kind === 'c' && contours[nodeTarget.i]}
        <path
          class="c-sel"
          d={contourSvg(contours[nodeTarget.i])}
          vector-effect="non-scaling-stroke"
        />
      {/if}
      {#each nodes as n, ni (ni)}
        {#each n.links as l, li (li)}
          <line
            class="handle-line"
            x1={n.x}
            y1={-n.y}
            x2={l[0]}
            y2={-l[1]}
            vector-effect="non-scaling-stroke"
          />
        {/each}
      {/each}
      {#each nodes as n, ni (ni)}
        {#if n.on}
          <rect
            data-glyph-node={JSON.stringify(n.ref)}
            class="node"
            class:sel={sameRef(selNode, n.ref)}
            x={n.x - hs * 0.8}
            y={-n.y - hs * 0.8}
            width={hs * 1.6}
            height={hs * 1.6}
            vector-effect="non-scaling-stroke"
          />
        {:else}
          <circle
            data-glyph-node={JSON.stringify(n.ref)}
            class="node ctl"
            class:sel={sameRef(selNode, n.ref)}
            cx={n.x}
            cy={-n.y}
            r={hs * 0.65}
            vector-effect="non-scaling-stroke"
          />
        {/if}
      {/each}
    {/if}
    {#if !editingTrace && curveNodes.length}
      {@const preview = editorBezierContour(curveNodes)}
      {#if preview}<path
          data-bezier-preview
          d={contourSvg(preview)}
          class="preview"
          vector-effect="non-scaling-stroke"
        />{/if}
      {#each curveNodes as node, i (i)}
        <line
          class="handle-line"
          x1={2 * node.point[0] - node.handle[0]}
          y1={-(2 * node.point[1] - node.handle[1])}
          x2={node.handle[0]}
          y2={-node.handle[1]}
          vector-effect="non-scaling-stroke"
        />
        <circle
          class="node"
          cx={node.point[0]}
          cy={-node.point[1]}
          r={hs * 0.8}
          vector-effect="non-scaling-stroke"
        />
        <circle
          class="node ctl"
          cx={node.handle[0]}
          cy={-node.handle[1]}
          r={hs * 0.6}
          vector-effect="non-scaling-stroke"
        />
      {/each}
    {/if}
    {#if !editingTrace && tool === 'erase' && eraserCursor && drag?.kind !== 'pan'}
      <g data-eraser-cursor pointer-events="none" fill="none">
        <circle
          cx={eraserCursor[0]}
          cy={-eraserCursor[1]}
          r={eraserSize / 2}
          stroke="white"
          stroke-width="3"
          vector-effect="non-scaling-stroke"
        />
        <circle
          cx={eraserCursor[0]}
          cy={-eraserCursor[1]}
          r={eraserSize / 2}
          stroke="#424653"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
        />
      </g>
    {/if}
    {#if editingTrace && traceBox && showTrace}
      <g transform={traceTransform} class="trace-selection">
        <rect
          data-trace-transform-box
          x={-traceBox.width / 2}
          y={-traceBox.height / 2}
          width={traceBox.width}
          height={traceBox.height}
          vector-effect="non-scaling-stroke"
        />
        <line
          x1={0}
          y1={-traceBox.height / 2}
          x2={0}
          y2={-traceBox.height / 2 - 24 * upp}
          vector-effect="non-scaling-stroke"
        />
        <circle
          data-trace-handle="rotate"
          cx={0}
          cy={-traceBox.height / 2 - 24 * upp}
          r={hs}
          vector-effect="non-scaling-stroke"
        />
        {#each Object.entries(TRACE_CORNERS) as [key, sign] (key)}
          <rect
            data-trace-handle={key}
            x={(sign[0] * traceBox.width) / 2 - hs}
            y={(sign[1] * traceBox.height) / 2 - hs}
            width={2 * hs}
            height={2 * hs}
            vector-effect="non-scaling-stroke"
          />
        {/each}
      </g>
    {/if}
  </svg>
  <p class="small muted hint">
    {#if msg}<span class="msg">{msg}</span>{/if}{t(
      editingTrace ? 'glyphPad.traceEditHint' : 'glyphPad.hint'
    )}
  </p>
  <div class="row foot">
    <input
      class="input sm component-name"
      placeholder={t('glyphEditor.componentName')}
      aria-label={t('glyphEditor.componentName')}
      bind:value={partName}
      data-component-name
    />
    <button
      class="btn sm"
      data-save-component
      disabled={empty || !partName.trim() || curveNodes.length > 0}
      onclick={saveComponent}>{t('glyphEditor.saveComponent')}</button
    >
    <span class="grow"></span>
    <button class="btn sm" onclick={oncancel}>{t('common.cancel')}</button>
    <button
      class="btn sm primary"
      data-save-drawing
      title={shortcutLabel('glyphSave')}
      disabled={curveNodes.length > 0}
      onclick={save}
      >{componentMode ? t('glyphEditor.saveComponentChanges') : t('glyphPad.save')}</button
    >
  </div>
</div>

<style>
  .trace-selection {
    stroke: var(--accent-text);
    stroke-width: 1.5;
  }
  [data-trace-transform-box] {
    fill: transparent;
    cursor: move;
    stroke-dasharray: 5 3;
  }
  .trace-selection line {
    pointer-events: none;
  }
  [data-trace-handle] {
    fill: var(--bg-elev);
    cursor: nwse-resize;
  }
  [data-trace-handle='sw'],
  [data-trace-handle='ne'] {
    cursor: nesw-resize;
  }
  [data-trace-handle='rotate'] {
    cursor: grab;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 30%);
    z-index: 400;
  }
  .pad {
    position: fixed;
    z-index: 401;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(980px, 96vw);
    max-height: 96vh;
    display: flex;
    flex-direction: column;
    overflow: auto;
    gap: 8px;
    padding: 14px 16px;
    box-shadow: var(--shadow-lg);
  }
  .head,
  .tools,
  .actions {
    gap: 10px;
    flex-wrap: wrap;
  }
  .actions {
    gap: 4px 6px;
    padding: 4px 6px;
    border-radius: var(--radius-sm);
    background: var(--bg-sunken);
  }
  .actions .target {
    margin-inline-end: 4px;
  }
  .tools label,
  .actions label {
    gap: 6px;
  }
  .bold-group {
    gap: 2px;
  }
  .num {
    width: 3ch;
    text-align: end;
  }
  .num-in {
    width: 76px;
  }
  .num-in.short {
    width: 58px;
  }
  .btn.icon.on {
    color: var(--accent-text);
  }
  .canvas {
    width: 100%;
    height: min(70vh, 680px);
    min-height: 240px;
    flex: 1 1 auto;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    touch-action: none;
    cursor: default;
    /* 画布上不选中、不拖拽：不然浏览器会把「按下拖动」接管成原生拖拽，光标变禁止符号、笔断掉 */
    user-select: none;
    -webkit-user-select: none;
    -webkit-user-drag: none;
  }
  .canvas * {
    -webkit-user-drag: none;
  }
  .canvas.pen {
    cursor: crosshair;
  }
  .canvas.erase {
    cursor: crosshair;
  }
  .canvas.panning {
    cursor: grabbing;
  }
  .body {
    fill: var(--bg-sunken);
    stroke: none;
  }
  .guide {
    stroke: var(--border-strong);
    stroke-width: 1.5;
    stroke-dasharray: 8 6;
  }
  .guide.base {
    stroke: var(--accent);
    stroke-width: 2.5;
    stroke-dasharray: none;
  }
  .guide-label {
    fill: var(--text-3);
    font-size: 34px;
    font-family: var(--font-ui);
    user-select: none;
    pointer-events: none;
  }
  .side {
    stroke: var(--border-strong);
    stroke-width: 1.5;
  }
  .adv-handle {
    fill: var(--accent);
    cursor: ew-resize;
  }
  .fill {
    fill: var(--text);
  }
  .c-sel {
    fill: color-mix(in srgb, var(--accent) 14%, transparent);
    stroke: var(--accent);
    stroke-width: 2;
    pointer-events: none;
  }
  .stroke {
    fill: none;
    stroke: var(--text);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .stroke.ghosted {
    opacity: 0.45;
  }
  .ink {
    fill: var(--text);
  }
  .stroke.sel {
    stroke: var(--accent-text);
  }
  .ink.sel {
    fill: var(--accent-text);
  }
  .preview {
    fill: color-mix(in srgb, var(--text) 35%, transparent);
    stroke: var(--accent);
    stroke-width: 1.5;
    stroke-dasharray: 6 4;
  }
  .rope,
  .rope-ring {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.5;
    pointer-events: none;
  }
  .rope-ring {
    stroke-dasharray: 4 3;
    opacity: 0.8;
  }
  .rope-tip {
    fill: var(--accent);
    pointer-events: none;
  }
  .sel-box,
  .band {
    fill: color-mix(in srgb, var(--accent) 8%, transparent);
    stroke: var(--accent);
    stroke-width: 1.5;
    stroke-dasharray: 6 4;
  }
  .sel-box {
    fill: none;
    pointer-events: none;
  }
  .scale-handle {
    fill: var(--bg-elev);
    stroke: var(--accent);
    stroke-width: 2;
    cursor: nesw-resize;
  }
  .handle-line {
    stroke: var(--text-3);
    stroke-width: 1;
    pointer-events: none;
  }
  .node {
    fill: var(--bg-elev);
    stroke: var(--accent);
    stroke-width: 1.5;
    pointer-events: none;
  }
  .node.ctl {
    stroke: var(--text-2);
  }
  .node.sel {
    fill: var(--accent);
  }
  .hint {
    margin: 0;
  }
  .msg {
    color: var(--accent-text);
    margin-inline-end: 8px;
  }
  .foot {
    gap: 6px;
    flex-wrap: wrap;
  }
  .component-name {
    width: 160px;
    min-width: 80px;
  }
  .custom-guide {
    stroke: var(--accent);
    stroke-width: 1.5;
    stroke-dasharray: 3 5;
    pointer-events: none;
  }
  .grid-origin {
    stroke: var(--accent);
    stroke-width: 2;
  }
</style>
