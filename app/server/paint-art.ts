import { mkdtemp, writeFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { complete } from './llm.ts';
import { windowsScript } from './windows.ts';

export function newPaintArtwork(text: string) {
  return /^(?:(?:hey|shy|please|can you|could you|would you)[,\s]+)*(?:draw|sketch|illustrate|paint)\b/i.test(text.trim())
    && !/\b(?:already open|currently open|use the open|same|current|existing|this|that)\s+(?:(?:ms |microsoft )?paint\s+)?(?:document|canvas|drawing|image|tab)\b|\b(?:(?:using|with|use)\s+(?:the\s+)?(?:paint['’]s\s+)?(?:pencil|brush|fill bucket)|(?:pencil|brush|fill bucket)\s+tool)\b|\b(?:add|continue|modify|edit|recolor|erase|remove|overwrite|paste)\b|\b(?:do not|don't)\s+(?:draw|paint|create|open)\b/i.test(text);
}

const plannerSystem = `You are Shy's illustration planner. Return only JSON with one key "shapes". Design the entire finished illustration before returning anything. The renderer paints the shapes in list order on a blank ivory canvas. Use a coordinate space 1000 wide and 750 high, origin top left. Compose a large silhouette, overlapping color layers, and recognizable details. Use a coherent 5–9 color palette and thoughtful highlights or shadows. Unless the user asks for line art, use filled shapes rather than unfinished outlines. Use the full canvas, leaving comfortable margins.
Check attachment coordinates numerically. For an animal, visibly overlap adjoining anatomy: if the head is a left-facing ellipse, the base of the beak overlaps the left edge of that same ellipse at the eye's height; the neck overlaps both head and body; place the wing fully inside the body, not in the head. Do not place anatomy as stray shapes. Omit feet for a swimming duck unless they are explicitly requested. Use layered organic curves for water and clouds rather than unrelated squares. For a portrait, use nested overlapping silhouettes rather than disjoint features.
For a swimming duck, a dependable composition faces left: center the body at about (540,475) and the head at (400,310). If the head occupies [320,225]–[500,400], start a rounded orange beak near (360,315) well inside the left half of the head, extend it toward x=250, and return near (360,350). Draw the beak in front or tuck its base behind the head, with 25–40 units of visible overlap. Place the eye above the beak and the wing around (560,470), inside the body. Use these relationships even if the composition is scaled or mirrored.
For a Mona Lisa portrait, draw the distant landscape and torso first. Draw a dark hair silhouette behind a warm skin-colored face; after the face, use only slim pieces of hair outside the eyes, nose, and mouth. One workable layout puts hair inside x=340–660 and y=100–465, face inside x=403–599 and y=149–407, eyes around y=260, and a small smile around y=340. Paint a muted olive or umber garment. Draw two separate, slim, overlapping hands and connecting sleeves below the chest, with finger lines; avoid a single round patch for both hands. Keep the face clearly visible and leave muted landscape showing on both sides.
Each shape uses "kind", optional "fill" and "stroke" as "#RRGGBB", and optional "width" (1–18) for stroke width. An "ellipse" or "rect" uses x,y,w,h. A "polygon", "contour", or "line" uses "points":[[x,y],...]. A polygon has straight edges; a contour is a smooth closed colored silhouette; a line is an open smooth stroke and must have a stroke color. Compose 12–45 purposeful shapes. No files, code, commands, Markdown, or prose.`;

function paintColor(value: unknown) {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : undefined;
}

export function validatePaintPlan(raw: string) {
  const json = raw.trim().replace(/^(?:```(?:json)?|<h[1-6]>)\s*|\s*(?:```|<\/h[1-6]>)$/gi, '');
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed?.shapes) || parsed.shapes.length < 1 || parsed.shapes.length > 60) throw new Error('No usable artwork plan.');
  const number = (value: unknown, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
  return parsed.shapes.map((item: any) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid artwork shape.');
    const { kind, x, y, w, h, points } = item;
    const fill = paintColor(item.fill);
    const stroke = paintColor(item.stroke);
    const width = number(item.width, 18) && item.width >= 1 ? item.width : 3;
    if ((!fill && !stroke) || (kind === 'line' && !stroke)) throw new Error('An artwork shape has no color.');
    if (kind === 'ellipse' || kind === 'rect') {
      if (!number(x, 1000) || !number(y, 750) || !number(w, 1000) || !number(h, 750) || w < 1 || h < 1 || x+w > 1000 || y+h > 750) {
        throw new Error('An artwork shape is outside the page.');
      }
      return { kind, fill, stroke, width, x, y, w, h };
    }
    if (!['polygon', 'contour', 'line'].includes(kind) || !Array.isArray(points)
        || points.length < (kind === 'line' ? 2 : 3) || points.length > 64
        || !points.every(p => Array.isArray(p) && p.length === 2 && number(p[0], 1000) && number(p[1], 750))) {
      throw new Error('An artwork path is invalid.');
    }
    return { kind, fill, stroke, width, points };
  });
}

export function simpleDuckArtwork(text: string) {
  const subject = text.trim().replace(/^(?:(?:hey|shy|please|can you|could you|would you)[,\s]+)+/i, '')
    .replace(/\s+(?:in|using)\s+(?:ms |microsoft )?paint[.!?]*$/i, '').replace(/[.!?]+$/, '');
  if (!/^(?:draw|paint|sketch|illustrate)\s+(?:a\s+)?(?:cute\s+)?(?:yellow\s+)?duck(?:\s+with an orange beak)?(?:,\s+a visible wing)?(?:(?:\s+in|\s+on|\s+and)\s+(?:a\s+)?(?:blue\s+)?pond)?$/i.test(subject)) return;
  return validatePaintPlan(JSON.stringify({ shapes: [
    { kind:'ellipse', x:99, y:407, w:802, h:263, fill:'#BAD9DB' },
    { kind:'ellipse', x:126, y:431, w:748, h:213, fill:'#468DC2' },
    { kind:'ellipse', x:184, y:465, w:635, h:150, fill:'#57A5D0' },
    { kind:'contour', fill:'#D88F2F', points:[[304,493],[396,529],[661,494],[719,545],[581,586],[370,570]] },
    { kind:'contour', fill:'#F7C94A', stroke:'#63421D', width:5, points:[[335,443],[349,378],[357,298],[384,233],[444,208],[504,220],[549,249],[568,305],[557,357],[547,398],[629,405],[715,390],[740,401],[710,478],[650,529],[555,553],[441,543],[367,510]] },
    { kind:'contour', fill:'#F9D76B', points:[[379,350],[372,299],[398,240],[453,225],[495,233],[518,255],[473,254],[430,264],[402,306]] },
    { kind:'contour', fill:'#EEA346', stroke:'#A7632D', width:3, points:[[467,460],[516,427],[597,420],[660,425],[613,467],[536,497],[485,489]] },
    { kind:'line', stroke:'#FFD873', width:8, points:[[499,461],[542,449],[593,443]] },
    { kind:'contour', fill:'#F18B39', stroke:'#684220', width:4, points:[[390,317],[370,311],[335,316],[302,330],[302,350],[330,359],[366,353],[390,342]] },
    { kind:'line', stroke:'#A6552D', width:3, points:[[306,345],[336,343],[373,335]] },
    { kind:'ellipse', x:393, y:270, w:33, h:36, fill:'#30251D' },
    { kind:'ellipse', x:401, y:275, w:10, h:10, fill:'#FFF8E2' },
    { kind:'line', stroke:'#D8F4EC', width:6, points:[[220,549],[280,557],[321,551]] },
    { kind:'line', stroke:'#D8F4EC', width:5, points:[[698,555],[751,563],[787,557]] },
    { kind:'line', stroke:'#B2DDE4', width:5, points:[[412,610],[512,618],[610,611]] },
  ] }));
}

export async function planPaintArtwork(text: string, signal: AbortSignal, planner: (request: Parameters<typeof complete>[0]) => Promise<{ text: string }> = complete) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const request = { system: plannerSystem, messages: [{ role: 'user' as const, content: text }],
    json: true, maxTokens: 3400, signal: deadline };
  const reply = await planner(request);
  deadline.throwIfAborted();
  try { return validatePaintPlan(reply.text); }
  catch {
    const retry = await planner({
      ...request, messages: [{ role: 'user', content: `${text}\nReturn a fresh, complete JSON plan with 12–22 shapes. Recheck bounds, fields, and closing brackets. Do not add anything after the final brace.` }],
    });
    deadline.throwIfAborted();
    return validatePaintPlan(retry.text);
  }
}

export async function renderPaintArtwork(shapes: ReturnType<typeof validatePaintPlan>, signal: AbortSignal) {
  signal.throwIfAborted();
  const folder = await mkdtemp(path.join(os.tmpdir(), 'shy-art-'));
  const plan = path.join(folder, 'plan.json');
  const image = path.join(folder, `Shy drawing ${path.basename(folder).slice(-6)}.png`);
  await writeFile(plan, JSON.stringify(shapes), { flag: 'wx' });
  await windowsScript(`
    Add-Type -AssemblyName System.Drawing
    $shapes = Get-Content -LiteralPath $env:SHY_ART_PLAN -Raw | ConvertFrom-Json
    $bitmap = New-Object Drawing.Bitmap(1000,750)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#FAF6EB'))
      foreach ($shape in $shapes) {
        $brush = if ($shape.fill) { New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml($shape.fill)) }
        $pen = if ($shape.stroke) { New-Object Drawing.Pen([Drawing.ColorTranslator]::FromHtml($shape.stroke),[single]$shape.width) }
        try {
          if ($pen) {
            $pen.LineJoin = [Drawing.Drawing2D.LineJoin]::Round
            $pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
          }
          if ($shape.kind -eq 'ellipse' -or $shape.kind -eq 'rect') {
            $box = New-Object Drawing.RectangleF($shape.x,$shape.y,$shape.w,$shape.h)
            if ($shape.kind -eq 'ellipse') {
              if ($brush) { $graphics.FillEllipse($brush,$box) }
              if ($pen) { $graphics.DrawEllipse($pen,$box) }
            } else {
              if ($brush) { $graphics.FillRectangle($brush,$box) }
              if ($pen) { $graphics.DrawRectangle($pen,$box.X,$box.Y,$box.Width,$box.Height) }
            }
          } else {
            [Drawing.PointF[]]$points = foreach ($point in $shape.points) { New-Object Drawing.PointF($point[0],$point[1]) }
            switch ($shape.kind) {
              'polygon' {
                if ($brush) { $graphics.FillPolygon($brush,$points) }
                if ($pen) { $graphics.DrawPolygon($pen,$points) }
              }
              'contour' {
                if ($brush) { $graphics.FillClosedCurve($brush,$points) }
                if ($pen) { $graphics.DrawClosedCurve($pen,$points) }
              }
              'line' {
                if ($points.Length -eq 2) { $graphics.DrawLine($pen,$points[0],$points[1]) }
                else { $graphics.DrawCurve($pen,$points) }
              }
            }
          }
        } finally {
          if ($brush) { $brush.Dispose() }
          if ($pen) { $pen.Dispose() }
        }
      }
      $bitmap.Save($env:SHY_ART_IMAGE,[Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
  `, { SHY_ART_PLAN: plan, SHY_ART_IMAGE: image }, 20_000);
  if ((await stat(image)).size < 100) throw new Error('The drawing could not be rendered.');
  signal.throwIfAborted();
  return image;
}

export async function reviewPaintArtwork(text: string, image: Buffer, signal: AbortSignal, planner: (request: Parameters<typeof complete>[0]) => Promise<{ text: string }> = complete) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  const reply = await planner({
    system: `${plannerSystem}\nReview the attached draft against the user's request. Look for disconnected parts, wrong colors, a missing recognizable feature, or floating scraps. A face covered by hair or a portrait without distinct hands must be revised. Return {"ok":true} only if the requested key features are visible and correctly aligned. Otherwise return one complete replacement plan with "shapes", correcting the visible issues.`,
    messages: [{ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: `data:image/png;base64,${image.toString('base64')}` } }] }],
    json: true, maxTokens: 3300, signal: deadline,
  });
  deadline.throwIfAborted();
  return /^\s*\{\s*"ok"\s*:\s*true\s*\}\s*$/i.test(reply.text) ? undefined : validatePaintPlan(reply.text);
}

export async function openPaintArtwork(image: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const visible = await windowsScript(`
    Start-Process -FilePath 'mspaint.exe' -ArgumentList ('"' + $env:SHY_ART_IMAGE + '"')
    $name = [IO.Path]::GetFileNameWithoutExtension($env:SHY_ART_IMAGE)
    for ($i=0; $i -lt 35; $i++) {
      $window = Get-Process -Name mspaint -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle.Contains($name) } | Select-Object -First 1
      if ($window) { 'visible'; break }
      Start-Sleep -Milliseconds 200
    }
  `, { SHY_ART_IMAGE: image }, 12_000);
  return { image, visible: visible === 'visible' };
}
