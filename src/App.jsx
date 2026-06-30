import React, { useMemo, useState } from 'react'
import { TextArea } from '@ngrok/mantle/text-area'
import { CodeBlock, supportedLanguages } from '@ngrok/mantle/code-block'
import { Select } from '@ngrok/mantle/select'
import { Label } from '@ngrok/mantle/label'
import { Input } from '@ngrok/mantle/input'
import { Button } from '@ngrok/mantle/button'
import { format } from 'date-fns'
import PrismCore from 'prismjs'
// URL for the WASM binary so Vite bundles it correctly
import resvgWasmUrl from '@resvg/resvg-wasm/index_bg.wasm?url'
// Import the pre-rendered gradient blur image
import gradientBlurUrl from '/rainbow.png?url'

const defaultCode = `# Try editing this YAML or paste your own\nname: Snipprok\nfeatures:\n  - syntax highlighting\n  - YAML by default\n  - Mantle UI\n`

const langAlias = {
  html: 'markup',
  xml: 'markup',
  javascript: 'javascript',
  js: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  json: 'json',
  jsx: 'jsx',
  tsx: 'tsx',
  css: 'css',
  yaml: 'yaml',
  yml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  python: 'python',
  py: 'python',
  ruby: 'ruby',
  rb: 'ruby',
  go: 'go',
  rust: 'rust',
  text: 'markup',
  plain: 'markup',
  plaintext: 'markup',
  txt: 'markup',
}

function mapLanguage(l) {
  return langAlias[l] || l || 'markup'
}

let prismReady = false
async function ensurePrismLanguages() {
  if (prismReady) return
  // Make Prism available to component modules that expect a global
  // eslint-disable-next-line no-undef
  globalThis.Prism = PrismCore
  await Promise.all([
    import('prismjs/components/prism-markup'),
    import('prismjs/components/prism-css'),
    import('prismjs/components/prism-clike'),
    import('prismjs/components/prism-javascript'),
    import('prismjs/components/prism-typescript'),
    import('prismjs/components/prism-jsx'),
    import('prismjs/components/prism-tsx'),
    import('prismjs/components/prism-json'),
    import('prismjs/components/prism-yaml'),
    import('prismjs/components/prism-bash'),
    import('prismjs/components/prism-python'),
    import('prismjs/components/prism-ruby'),
    import('prismjs/components/prism-go'),
    import('prismjs/components/prism-rust'),
  ])
  prismReady = true
}

// Robust color normalizer using canvas. Reads back the rasterized sRGB pixel so
// any input (oklch, display-p3, named, etc.) becomes a plain rgb()/rgba()
// string that satori can parse. Current Chrome echoes oklch back from
// `fillStyle`, so a pixel readback is required rather than reading `fillStyle`.
let __colorCtx = null
function normalizeCssColor(input) {
  try {
    if (!__colorCtx) {
      const c = document.createElement('canvas')
      c.width = c.height = 1
      __colorCtx = c.getContext('2d', { willReadFrequently: true })
    }
    const ctx = __colorCtx
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000000'
    ctx.fillStyle = String(input || '')
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    if (a === 255) return `rgb(${r}, ${g}, ${b})`
    return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`
  } catch {
    return String(input || '')
  }
}

function readMantleCodeBlockStyles(snippetEl) {
  const preEl = snippetEl.querySelector('pre')
  const bodyEl = preEl?.parentElement || null // CodeBlock.Body
  const rootEl = bodyEl?.parentElement || preEl?.parentElement || snippetEl // CodeBlock.Root
  const preStyle = preEl ? getComputedStyle(preEl) : null
  const rootStyle = rootEl ? getComputedStyle(rootEl) : null
  const px = (v) => (v ? parseFloat(v) || 0 : 0)
  const parseRadius = (v) => {
    if (!v) return 8
    const first = String(v).split(/[\s\/]/)[0]
    const n = parseFloat(first)
    return Number.isFinite(n) ? n : 8
  }
  return {
    // inner pre paddings
    paddingTop: preStyle ? px(preStyle.paddingTop) : 16,
    paddingRight: preStyle ? px(preStyle.paddingRight) : 16,
    paddingBottom: preStyle ? px(preStyle.paddingBottom) : 16,
    paddingLeft: preStyle ? px(preStyle.paddingLeft) : 16,
    // root border & bg (normalized to rgb/rgba)
    codeBg: normalizeCssColor(rootStyle ? rootStyle.backgroundColor : 'transparent'),
    codeBorderColor: normalizeCssColor(rootStyle ? rootStyle.borderLeftColor : 'transparent'),
    codeBorderWidth: rootStyle ? px(rootStyle.borderLeftWidth || rootStyle.borderTopWidth) : 1,
    codeBorderRadius: parseRadius(rootStyle ? rootStyle.borderRadius : '0.75rem'),
  }
}

function flattenTokensToLines(tokens) {
  const lines = [[]]
  function mergeTypes(type, alias) {
    const arr = []
    if (type) arr.push(type)
    if (alias) {
      if (Array.isArray(alias)) arr.push(...alias)
      else arr.push(alias)
    }
    // De-duplicate while preserving order
    return Array.from(new Set(arr))
  }
  function walk(token, types) {
    if (typeof token === 'string') {
      const parts = token.split('\n')
      parts.forEach((part, idx) => {
        if (idx > 0) lines.push([])
        if (part.length) lines[lines.length - 1].push({ text: part, types })
      })
    } else if (typeof token.content === 'string') {
      const merged = mergeTypes(token.type, token.alias)
      walk(token.content, merged)
    } else if (Array.isArray(token.content)) {
      const merged = mergeTypes(token.type, token.alias)
      token.content.forEach((t) => walk(t, merged))
    }
  }
  tokens.forEach((t) => walk(t, typeof t === 'string' ? [] : mergeTypes(t.type, t.alias)))
  // Trim trailing empty lines (no segments) to match visual rendering
  while (lines.length > 1 && lines[lines.length - 1].length === 0) {
    lines.pop()
  }
  return lines
}

function preserveSpaces(s) {
  return s.replace(/\t/g, '  ').replace(/ /g, '\u00A0')
}

async function fetchFontData() {
  // Prefer a local TTF to satisfy satori's font parser
  const localTtf = '/fonts/JetBrainsMono-Regular.ttf'
  const cdnTtf = 'https://cdn.jsdelivr.net/gh/JetBrains/JetBrainsMono@v2.304/fonts/ttf/JetBrainsMono-Regular.ttf'
  // Additional fallback through jsdelivr npm mirror (fontsource)
  const cdnTtf2 = 'https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono@5.0.21/files/jetbrains-mono-latin-400-normal.ttf'

  const tryFetch = async (url) => {
    try {
      const resp = await fetch(url, { mode: 'cors' })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      return await resp.arrayBuffer()
    } catch (e) {
      return null
    }
  }

  return (
    (await tryFetch(localTtf)) ||
    (await tryFetch(cdnTtf)) ||
    (await tryFetch(cdnTtf2))
  )
}

// Fetch gradient image as base64 data URL for satori
async function fetchGradientImageData() {
  try {
    const resp = await fetch(gradientBlurUrl)
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const blob = await resp.blob()
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch (e) {
    console.error('Failed to load gradient image:', e)
    return null
  }
}

// Ensure resvg wasm is initialized once per session
let resvgInitialized = false

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n))
}

// Fallback style constants for the PNG export, matching Mantle's CodeBlock in
// dark mode (bg-card = neutral-100, border-gray-300, rounded-md, p-6). The
// export prefers values read live from the rendered CodeBlock and only falls
// back to these.
const CODE_BLOCK_BG = '#171717' // bg-card (--background-color-card / neutral-100)
const CODE_BLOCK_BORDER_COLOR = 'rgb(64, 64, 64)' // border-gray-300
const CODE_BLOCK_BORDER_RADIUS = 6 // rounded-md
const CODE_BLOCK_PADDING = 24 // p-6

// Gradient glow defaults (ngrok.com variant). Glow size is a percent of the
// snippet width; the blob keeps its 16:9 aspect and is centered.
const DEFAULT_GLOW_SIZE = 90 // percent of snippet width
const DEFAULT_GLOW_OPACITY = 0.4

// bg-base (neutral-50) — the flat dark backdrop used for the ngrok.ai variant.
const BG_BASE = 'rgb(18, 18, 18)'

// Brand variants. ngrok.com gets the rainbow gradient glow; ngrok.ai is a flat
// bg-base backdrop with no gradient.
const VARIANTS = {
  'ngrok.com': { gradient: true },
  'ngrok.ai': { gradient: false },
}

// Syntax colors mirroring Mantle's Shiki theme in dark mode (the palette used
// on ngrok.com / ngrok.ai code blocks). Token classes from Prism are mapped to
// the same -700 palette colors that the live site's --shiki-token-* vars use.
const SYNTAX_DEFAULT = '#ffffff' // --shiki-foreground (text-strong)
const SYNTAX_THEME = {
  comment: 'rgba(255, 255, 255, 0.5)', // text-muted
  prolog: 'rgba(255, 255, 255, 0.5)',
  doctype: 'rgba(255, 255, 255, 0.5)',
  cdata: 'rgba(255, 255, 255, 0.5)',
  keyword: '#dab2ff', // purple-700
  atrule: '#dab2ff',
  important: '#dab2ff',
  selector: '#dab2ff',
  'attr-name': '#dab2ff',
  tag: '#dab2ff',
  function: '#74d4ff', // sky-700
  'function-variable': '#74d4ff',
  operator: '#74d4ff',
  punctuation: '#74d4ff',
  entity: '#74d4ff',
  url: '#74d4ff',
  string: '#5ee9b5', // emerald-700
  char: '#5ee9b5',
  'attr-value': '#5ee9b5',
  regex: '#5ee9b5',
  inserted: '#5ee9b5',
  number: '#ffd230', // amber-700
  boolean: '#ffd230',
  constant: '#ffd230',
  symbol: '#ffd230',
  'class-name': '#ffd230',
  builtin: '#ffd230',
  namespace: '#ffd230',
  property: '#ffa1ad', // rose-700
  key: '#ffa1ad',
  parameter: '#ffa1ad',
}

export default function App() {
  const [code, setCode] = useState(defaultCode)
  const [lang, setLang] = useState('yaml')

  // Stylization controls
  const [variant, setVariant] = useState('ngrok.com')
  const [fontSize, setFontSize] = useState(13)
  const [background, setBackground] = useState('#121212')
  const [padding, setPadding] = useState(48)
  const [glowSize, setGlowSize] = useState(DEFAULT_GLOW_SIZE)
  const [glowOpacity, setGlowOpacity] = useState(DEFAULT_GLOW_OPACITY)

  const showGradient = VARIANTS[variant].gradient
  const [scale, setScale] = useState('2') // 1x, 2x, 3x
  const [width, setWidth] = useState(640) // px width of the snippet

  // Edit-friendly string states to allow empty while typing
  const [widthInput, setWidthInput] = useState(String(width))
  const [paddingInput, setPaddingInput] = useState(String(padding))

  const languages = useMemo(() => Array.from(supportedLanguages), [])

  function colorForTypes(types, colors, defaultColor) {
    // Resolve a segment's color from its Prism token types. `key`/`property`
    // come first so YAML/JSON keys (tagged `key atrule` by Prism) land on the
    // rose property color rather than the purple atrule/keyword color, matching
    // ngrok's Shiki output.
    const priority = ['key','property','parameter','keyword','atrule','important','selector','attr-name','tag','function','class-name','builtin','constant','boolean','number','symbol','namespace','string','char','attr-value','regex','inserted','operator','punctuation','entity','url','comment']
    for (const p of priority) if (types?.includes(p) && colors[p]) return colors[p]
    if (types) {
      for (const t of types) if (colors[t]) return colors[t]
    }
    return defaultColor
  }

  function handleWidthChange(e) {
    const v = e.target.value
    setWidthInput(v)
    if (v === '') return
    const n = Number(v)
    if (Number.isFinite(n)) {
      const c = clamp(Math.round(n), 320, 1600)
      setWidth(c)
    }
  }

  function handleWidthBlur() {
    if (widthInput === '') {
      setWidthInput(String(width))
      return
    }
    const n = Number(widthInput)
    if (!Number.isFinite(n)) {
      setWidthInput(String(width))
      return
    }
    const c = clamp(Math.round(n), 320, 1600)
    setWidth(c)
    setWidthInput(String(c))
  }

  function handlePaddingChange(e) {
    const v = e.target.value
    setPaddingInput(v)
    if (v === '') return
    const n = Number(v)
    if (Number.isFinite(n)) {
      const c = clamp(Math.round(n), 0, 96)
      setPadding(c)
    }
  }

  function handlePaddingBlur() {
    if (paddingInput === '') {
      setPaddingInput(String(padding))
      return
    }
    const n = Number(paddingInput)
    if (!Number.isFinite(n)) {
      setPaddingInput(String(padding))
      return
    }
    const c = clamp(Math.round(n), 0, 96)
    setPadding(c)
    setPaddingInput(String(c))
  }

  async function handleDownload() {
    const el = document.getElementById('snippet')
    if (!el) return

    try {
      // Ensure web fonts are loaded (JetBrains Mono from page CSS)
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready
      }

      // Load Prism and grammars dynamically and set global
      await ensurePrismLanguages()

      // Use the Mantle Shiki syntax palette so the export matches the preview.
      const colors = SYNTAX_THEME
      const defaultColor = SYNTAX_DEFAULT

      // Read Mantle CodeBlock computed styles (bg, border, padding)
      const mantle = readMantleCodeBlockStyles(el)

      // Resolve language and tokenize
      const prismLang = mapLanguage(lang)
      const grammar = PrismCore.languages[prismLang] || PrismCore.languages.markup
      const tokens = PrismCore.tokenize(code, grammar)
      const lines = flattenTokensToLines(tokens)

      // Determine export size deterministically, independent of DOM rounding
      const rect = el.getBoundingClientRect()
      const widthPx = Math.max(1, Math.ceil(rect.width))
      const lineHeight = 1.5
      const lineHeightPx = fontSize * lineHeight
      const outerPaddingV = padding * 2
      // Inner paddings/border read live from the rendered Mantle CodeBlock so
      // the export stays pixel-matched to the preview.
      const innerPadTop = mantle.paddingTop || CODE_BLOCK_PADDING
      const innerPadRight = mantle.paddingRight || CODE_BLOCK_PADDING
      const innerPadBottom = mantle.paddingBottom || CODE_BLOCK_PADDING
      const innerPadLeft = mantle.paddingLeft || CODE_BLOCK_PADDING
      const innerBorderW = mantle.codeBorderWidth || 1
      const innerPaddingV = innerPadTop + innerPadBottom
      const innerBorderV = innerBorderW * 2
      const contentV = lines.length * lineHeightPx
      const heightPx = Math.max(1, Math.ceil(outerPaddingV + innerPaddingV + innerBorderV + contentV))

      // Gradient blob: glowSize% of the snippet width, 16:9 aspect, centered.
      const gradientW = Math.round(widthPx * (glowSize / 100))
      const gradientH = Math.round((gradientW * 9) / 16)
      const gradientLeft = Math.round((widthPx - gradientW) / 2)
      const gradientTop = Math.round((heightPx - gradientH) / 2)

      // Load gradient image as data URL for satori (ngrok.com variant only)
      const gradientDataUrl = showGradient ? await fetchGradientImageData() : null

      // Build a React-like tree for satori
      const tree = (
        React.createElement(
          'div',
          {
            style: {
              position: 'relative',
              width: widthPx,
              height: heightPx,
              backgroundColor: normalizeCssColor(background),
              color: defaultColor,
              padding,
              borderRadius: 0,
              display: 'flex',
              flexDirection: 'column',
              fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
              fontSize,
              lineHeight,
              boxSizing: 'border-box',
              overflow: 'hidden',
            },
          },
          // Gradient blur image (pre-rendered PNG)
          gradientDataUrl && React.createElement(
            'img',
            {
              src: gradientDataUrl,
              style: {
                position: 'absolute',
                top: gradientTop,
                left: gradientLeft,
                width: gradientW,
                height: gradientH,
                opacity: glowOpacity,
              },
            }
          ),
          // Code block container
          React.createElement(
            'div',
            {
              style: {
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                backgroundColor: CODE_BLOCK_BG,
                color: defaultColor,
                borderRadius: mantle.codeBorderRadius ?? CODE_BLOCK_BORDER_RADIUS,
                borderWidth: innerBorderW,
                borderStyle: 'solid',
                borderColor: mantle.codeBorderColor || CODE_BLOCK_BORDER_COLOR,
                paddingTop: innerPadTop,
                paddingRight: innerPadRight,
                paddingBottom: innerPadBottom,
                paddingLeft: innerPadLeft,
                boxSizing: 'border-box',
                width: '100%',
                height: '100%',
              },
            },
            lines.map((segments, i) => (
              React.createElement(
                'div',
                { key: i, style: { display: 'flex', flexDirection: 'row', alignItems: 'baseline', minHeight: lineHeightPx } },
                segments.map((seg, j) => (
                  React.createElement(
                    'span',
                    { key: j, style: { color: colorForTypes(seg.types, colors, defaultColor) } },
                    preserveSpaces(seg.text || '')
                  )
                ))
              )
            ))
          )
        )
      )

      // Lazy-load satori & resvg-wasm
      const [{ default: satori }, { Resvg, initWasm }] = await Promise.all([
        import('satori'),
        import('@resvg/resvg-wasm'),
      ])

      // Initialize resvg wasm once
      if (!resvgInitialized) {
        await initWasm(resvgWasmUrl)
        resvgInitialized = true
      }

      // Load font bytes (TTF only; WOFF2 is not supported by satori's font parser)
      const fontData = await fetchFontData()
      if (!fontData) throw new Error('Failed to load font (TTF) for rendering')

      // Generate SVG with satori
      const svg = await satori(tree, {
        width: widthPx,
        height: heightPx,
        fonts: [
          {
            name: 'JetBrains Mono',
            data: fontData,
            weight: 400,
            style: 'normal',
          },
        ],
      })

      // Rasterize SVG to PNG with zoom
      const zoom = Number(scale) || 1
      const resvg = new Resvg(svg, {
        fitTo: { mode: 'zoom', value: zoom },
      })
      const pngData = resvg.render()
      const pngBuffer = pngData.asPng()

      const blob = new Blob([pngBuffer], { type: 'image/png' })
      const blobUrl = URL.createObjectURL(blob)
      triggerDownload(blobUrl, zoom)
      URL.revokeObjectURL(blobUrl)
    } catch (err) {
      console.error('PNG export failed:', err)
      alert('PNG export failed. See console for details.')
    }
  }

  function triggerDownload(url, pixelRatio) {
    const a = document.createElement('a')
    const date = format(new Date(), 'yyyy-MM-dd')
    const suffix = pixelRatio > 1 ? `@${pixelRatio}x` : ''
    a.href = url
    a.download = `snipprok-${date}${suffix}.png`
    a.click()
  }

  return (
    <div className="h-screen bg-surface text-body grid grid-cols-[320px_1fr]">
      {/* Left control panel */}
      <aside className="border-r border-border p-4 overflow-y-auto bg-surface/60">
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-semibold">Snipprok</h1>
            <p className="opacity-70">React Code Snippet Stylizer</p>
          </div>

          <div className="grid gap-2">
            <Label>Site style</Label>
            <div className="grid grid-cols-2 gap-1 rounded-md border border-card bg-card p-1">
              {Object.keys(VARIANTS).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVariant(v)}
                  aria-pressed={variant === v}
                  className={
                    'rounded px-2 py-1.5 text-sm font-medium transition-colors ' +
                    (variant === v
                      ? 'bg-neutral-500/15 text-strong'
                      : 'text-muted hover:text-strong')
                  }
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {showGradient && (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="glow-size">Glow size</Label>
                <span className="text-sm text-muted tabular-nums">{glowSize}%</span>
              </div>
              <input
                id="glow-size"
                type="range"
                min={20}
                max={160}
                step={5}
                value={glowSize}
                onChange={(e) => setGlowSize(Number(e.target.value))}
                className="w-full accent-primary"
              />
              <div className="flex items-center justify-between">
                <Label htmlFor="glow-intensity">Glow intensity</Label>
                <span className="text-sm text-muted tabular-nums">{Math.round(glowOpacity * 100)}%</span>
              </div>
              <input
                id="glow-intensity"
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(glowOpacity * 100)}
                onChange={(e) => setGlowOpacity(Number(e.target.value) / 100)}
                className="w-full accent-primary"
              />
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="language">Language</Label>
            <Select.Root value={lang} onValueChange={setLang}>
              <Select.Trigger aria-label="Language">
                <Select.Value placeholder="Select language" />
              </Select.Trigger>
              <Select.Content width="content">
                {languages.map((l) => (
                  <Select.Item key={l} value={l}>{l}</Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="font-size">Font size (px)</Label>
            <Input
              id="font-size"
              type="number"
              min={8}
              max={48}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value) || 0)}
            />
          </div>

          {/* Background picker removed per request */}

          <div className="grid gap-2">
            <Label htmlFor="padding">Padding (px)</Label>
            <Input
              id="padding"
              type="number"
              min={0}
              max={96}
              value={paddingInput}
              onChange={handlePaddingChange}
              onBlur={handlePaddingBlur}
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="width-number">Width (px)</Label>
            <Input
              id="width-number"
              type="number"
              min={320}
              max={1600}
              value={widthInput}
              onChange={handleWidthChange}
              onBlur={handleWidthBlur}
            />
            <input
              id="width-range"
              type="range"
              min={320}
              max={1600}
              step={10}
              value={width}
              onChange={(e) => { const val = Number(e.target.value) || width; setWidth(val); setWidthInput(String(val)); }}
              className="w-full accent-primary"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="scale">Scale</Label>
            <Select.Root value={scale} onValueChange={setScale}>
              <Select.Trigger aria-label="Scale">
                <Select.Value placeholder="Select scale" />
              </Select.Trigger>
              <Select.Content width="content">
                <Select.Item value="1">1x</Select.Item>
                <Select.Item value="2">2x</Select.Item>
                <Select.Item value="3">3x</Select.Item>
              </Select.Content>
            </Select.Root>
          </div>

          <Button appearance="primary" onClick={handleDownload} className="w-full">Download PNG</Button>
        </div>
      </aside>

      {/* Right content: merged editor + preview */}
      <main className="overflow-auto p-6">
        <div className="mx-auto" style={{ width }}>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="code">Code</Label>
              <TextArea
                id="code"
                appearance="monospaced"
                rows={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Paste your code here..."
              />
            </div>
            <div
              id="snippet"
              className="relative overflow-hidden"
              style={{
                backgroundColor: background,
                padding,
                fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
              }}
            >
              {/* Rainbow gradient blur (behind code block) — ngrok.com variant only */}
              {showGradient && (
                <img
                  src={gradientBlurUrl}
                  alt=""
                  className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    width: `${glowSize}%`,
                    height: 'auto',
                    opacity: glowOpacity,
                  }}
                />
              )}
              {/* Code block (above gradient) — bg-card (#171717) per Mantle */}
              <CodeBlock.Root className="relative" style={{ backgroundColor: CODE_BLOCK_BG }}>
                <CodeBlock.Body>
                  <CodeBlock.Code className="!p-6" language={lang} value={code} style={{ fontSize: `${fontSize}px` }} />
                </CodeBlock.Body>
              </CodeBlock.Root>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
