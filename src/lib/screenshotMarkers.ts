export interface ScreenshotMarker {
  id: string;
  index: number; // 1-based display number
  image: number; // 0-based attachment index
  x: number; // 0-100 percentage
  y: number; // 0-100 percentage
  width: number; // 0-100 percentage
  height: number; // 0-100 percentage
  label: string;
  detail?: string;
}

export interface VisualScreenItem {
  label: string;
  value?: string;
  kind?: 'menu' | 'button' | 'dropdown' | 'toggle' | 'input' | 'item';
  step?: number;
  detail?: string;
}

export interface VisualScreenPanel {
  title: string;
  step?: number;
  detail?: string;
  items: VisualScreenItem[];
}

export interface VisualScreenSpec {
  id: string;
  title: string;
  subtitle?: string;
  appType?: 'browser' | 'desktop';
  sidebarTitle?: string;
  sidebarItems?: VisualScreenItem[];
  mainTitle?: string;
  toolbarButtons?: VisualScreenItem[];
  panels: VisualScreenPanel[];
}

export type VisualGuideTab = 'google' | 'groq' | 'slots';

export interface ParsedScreenshotResponse {
  cleanText: string;
  markers: ScreenshotMarker[];
  visualScreens: VisualScreenSpec[];
  visualGuideTabs: VisualGuideTab[];
}

const MARKER_TOKEN_RE = /\[\[HB1_MARKER\s+([\s\S]*?)\]\]/g;
const VISUAL_SCREEN_TOKEN_RE = /\[\[HB1_VISUAL_SCREEN\s+([\s\S]*?)\]\]/g;
const VISUAL_GUIDE_TOKEN_RE = /\[\[HB1_VISUAL_GUIDE\s+([\s\S]*?)\]\]/g;
const INCOMPLETE_MARKER_TAIL_RE =
  /\[\[HB1_(?:MARKER|VISUAL_SCREEN|VISUAL_GUIDE)[\s\S]*$/;

const SENSITIVE_LABEL_RE =
  /\b(password|passwd|passcode|otp|secret|access[_\s-]?token|auth[_\s-]?token|bearer|cvv|pin\s*code|credit\s*card)\b/i;

const MAX_MARKERS = 8;
const MAX_VISUAL_SCREENS = 3;
const MAX_LABEL_LENGTH = 56;
const MAX_DETAIL_LENGTH = 180;

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

export function toBengaliDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => BENGALI_DIGITS[Number(d)] ?? d);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function extractBoxValues(
  obj: Record<string, unknown>,
  scaleFactor: number
): { x: number; y: number; width: number; height: number } | null {
  if (Array.isArray(obj.box_2d) && obj.box_2d.length === 4) {
    const [ymin, xmin, ymax, xmax] = obj.box_2d.map((n) => Number(n) * 0.1);
    if ([ymin, xmin, ymax, xmax].every((v) => Number.isFinite(v))) {
      return {
        x: xmin,
        y: ymin,
        width: xmax - xmin,
        height: ymax - ymin,
      };
    }
  }

  const rawX = Number(obj.x) * scaleFactor;
  const rawY = Number(obj.y) * scaleFactor;
  const rawW = Number(obj.width) * scaleFactor;
  const rawH = Number(obj.height) * scaleFactor;

  if (
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH)
  ) {
    return null;
  }

  return { x: rawX, y: rawY, width: rawW, height: rawH };
}

function normalizeMarkerCandidate(
  obj: Record<string, unknown>,
  attachmentCount: number | undefined,
  fallbackIndex: number,
  scaleFactor: number
): (ScreenshotMarker & { _sortStep: number }) | null {
  const rawImage = typeof obj.image === 'number' ? obj.image : Number(obj.image ?? 0);
  if (!Number.isFinite(rawImage) || rawImage < 0) {
    return null;
  }
  const image = Math.floor(rawImage);
  if (typeof attachmentCount === 'number' && (attachmentCount <= 0 || image >= attachmentCount)) {
    return null;
  }

  const box = extractBoxValues(obj, scaleFactor);
  if (!box || box.width <= 0 || box.height <= 0) {
    return null;
  }

  const x = clamp(box.x, 0, 98);
  const y = clamp(box.y, 0, 98);
  const width = clamp(box.width, 2, 100 - x);
  const height = clamp(box.height, 2, 100 - y);

  if (width <= 0 || height <= 0) {
    return null;
  }

  const rawLabel = typeof obj.label === 'string' ? obj.label.replace(/\s+/g, ' ').trim() : '';
  if (!rawLabel || SENSITIVE_LABEL_RE.test(rawLabel)) {
    return null;
  }

  const label =
    rawLabel.length > MAX_LABEL_LENGTH
      ? `${rawLabel.slice(0, MAX_LABEL_LENGTH - 1).trim()}…`
      : rawLabel;

  const rawDetail =
    typeof obj.detail === 'string'
      ? obj.detail.replace(/\s+/g, ' ').trim()
      : typeof obj.instruction === 'string'
        ? obj.instruction.replace(/\s+/g, ' ').trim()
        : '';

  const safeDetail =
    rawDetail && !SENSITIVE_LABEL_RE.test(rawDetail)
      ? rawDetail.length > MAX_DETAIL_LENGTH
        ? `${rawDetail.slice(0, MAX_DETAIL_LENGTH - 1).trim()}…`
        : rawDetail
      : undefined;

  const rawStep = typeof obj.step === 'number' ? obj.step : Number(obj.step);
  const sortStep = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : fallbackIndex;

  return {
    id: `marker-${image}-${fallbackIndex}-${Math.round(x)}-${Math.round(y)}`,
    index: fallbackIndex,
    image,
    x,
    y,
    width,
    height,
    label,
    detail: safeDetail,
    _sortStep: sortStep,
  };
}

function normalizeVisualItem(raw: unknown): VisualScreenItem | null {
  if (typeof raw === 'string') {
    const label = raw.replace(/\s+/g, ' ').trim();
    return label ? { label: label.slice(0, 80) } : null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const label = typeof obj.label === 'string' ? obj.label.replace(/\s+/g, ' ').trim() : '';
  if (!label || SENSITIVE_LABEL_RE.test(label)) return null;

  const value =
    typeof obj.value === 'string' && !SENSITIVE_LABEL_RE.test(obj.value)
      ? obj.value.replace(/\s+/g, ' ').trim().slice(0, 90)
      : undefined;
  const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : undefined;
  const kind: VisualScreenItem['kind'] =
    rawKind === 'menu' ||
    rawKind === 'button' ||
    rawKind === 'dropdown' ||
    rawKind === 'toggle' ||
    rawKind === 'input' ||
    rawKind === 'item'
      ? rawKind
      : undefined;

  const rawStep = Number(obj.step);
  const step = Number.isFinite(rawStep) && rawStep >= 1 && rawStep <= 12 ? Math.floor(rawStep) : undefined;
  const rawDetail =
    typeof obj.detail === 'string'
      ? obj.detail.replace(/\s+/g, ' ').trim()
      : typeof obj.instruction === 'string'
        ? obj.instruction.replace(/\s+/g, ' ').trim()
        : '';
  const detail =
    rawDetail && !SENSITIVE_LABEL_RE.test(rawDetail)
      ? rawDetail.slice(0, MAX_DETAIL_LENGTH)
      : undefined;

  return {
    label: label.slice(0, 80),
    value,
    kind,
    step,
    detail,
  };
}

function normalizeVisualScreen(raw: unknown, idx: number): VisualScreenSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.replace(/\s+/g, ' ').trim().slice(0, 120)
      : '';
  if (!title) return null;

  const subtitle =
    typeof obj.subtitle === 'string' && obj.subtitle.trim()
      ? obj.subtitle.replace(/\s+/g, ' ').trim().slice(0, 120)
      : undefined;
  const appType = obj.appType === 'desktop' ? 'desktop' : 'browser';
  const sidebarTitle =
    typeof obj.sidebarTitle === 'string' && obj.sidebarTitle.trim()
      ? obj.sidebarTitle.replace(/\s+/g, ' ').trim().slice(0, 60)
      : undefined;
  const mainTitle =
    typeof obj.mainTitle === 'string' && obj.mainTitle.trim()
      ? obj.mainTitle.replace(/\s+/g, ' ').trim().slice(0, 80)
      : undefined;

  const sidebarItems = Array.isArray(obj.sidebarItems)
    ? obj.sidebarItems
        .map(normalizeVisualItem)
        .filter((x): x is VisualScreenItem => Boolean(x))
        .slice(0, 10)
    : undefined;

  const toolbarButtons = Array.isArray(obj.toolbarButtons)
    ? obj.toolbarButtons
        .map(normalizeVisualItem)
        .filter((x): x is VisualScreenItem => Boolean(x))
        .slice(0, 6)
    : undefined;

  const panels: VisualScreenPanel[] = Array.isArray(obj.panels)
    ? obj.panels
        .map((p): VisualScreenPanel | null => {
          if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
          const pObj = p as Record<string, unknown>;
          const pTitle =
            typeof pObj.title === 'string' && pObj.title.trim()
              ? pObj.title.replace(/\s+/g, ' ').trim().slice(0, 80)
              : '';
          if (!pTitle) return null;
          const items = Array.isArray(pObj.items)
            ? pObj.items
                .map(normalizeVisualItem)
                .filter((x): x is VisualScreenItem => Boolean(x))
                .slice(0, 10)
            : [];
          const rawStep = Number(pObj.step);
          const step =
            Number.isFinite(rawStep) && rawStep >= 1 && rawStep <= 12
              ? Math.floor(rawStep)
              : undefined;
          const detail =
            typeof pObj.detail === 'string' && pObj.detail.trim()
              ? pObj.detail.replace(/\s+/g, ' ').trim().slice(0, MAX_DETAIL_LENGTH)
              : undefined;
          return { title: pTitle, step, detail, items };
        })
        .filter((x): x is VisualScreenPanel => Boolean(x))
        .slice(0, 6)
    : [];

  if (
    panels.length === 0 &&
    (!sidebarItems || sidebarItems.length === 0) &&
    (!toolbarButtons || toolbarButtons.length === 0)
  ) {
    return null;
  }

  return {
    id: `vscreen-${idx}-${title.slice(0, 18).replace(/[^a-zA-Z0-9]/g, '')}`,
    title,
    subtitle,
    appType,
    sidebarTitle,
    sidebarItems,
    mainTitle,
    toolbarButtons,
    panels,
  };
}

export function stripScreenshotMarkers(rawContent: string): string {
  if (!rawContent) return '';
  return rawContent
    .replace(MARKER_TOKEN_RE, '')
    .replace(VISUAL_SCREEN_TOKEN_RE, '')
    .replace(VISUAL_GUIDE_TOKEN_RE, '')
    .replace(INCOMPLETE_MARKER_TAIL_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseScreenshotMarkers(
  rawContent: string,
  options: { attachmentCount?: number; streaming?: boolean } = {}
): ParsedScreenshotResponse {
  if (!rawContent) {
    return { cleanText: '', markers: [], visualScreens: [], visualGuideTabs: [] };
  }

  const parsedObjects: Record<string, unknown>[] = [];
  const visualScreens: VisualScreenSpec[] = [];
  const visualGuideTabs: VisualGuideTab[] = [];

  let cleanText = rawContent.replace(MARKER_TOKEN_RE, (_fullMatch, jsonPayload: string) => {
    try {
      const cleanedJson = jsonPayload.trim().replace(/,\s*\}$/, '}');
      const parsed = JSON.parse(cleanedJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedObjects.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed JSON safely
    }
    return '';
  });

  cleanText = cleanText.replace(VISUAL_SCREEN_TOKEN_RE, (_fullMatch, jsonPayload: string) => {
    if (visualScreens.length < MAX_VISUAL_SCREENS) {
      try {
        const cleanedJson = jsonPayload.trim().replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(cleanedJson);
        const normalized = normalizeVisualScreen(parsed, visualScreens.length);
        if (normalized) {
          visualScreens.push(normalized);
        }
      } catch {
        // Ignore malformed JSON safely
      }
    }
    return '';
  });

  cleanText = cleanText.replace(VISUAL_GUIDE_TOKEN_RE, (_fullMatch, jsonPayload: string) => {
    try {
      const cleanedJson = jsonPayload.trim().replace(/,\s*\}$/, '}');
      const parsed = JSON.parse(cleanedJson) as { tab?: unknown; preset?: unknown };
      const rawTab = String(parsed?.tab ?? parsed?.preset ?? 'google').toLowerCase();
      const normalizedTab: VisualGuideTab =
        rawTab.includes('groq')
          ? 'groq'
          : rawTab.includes('slot') || rawTab.includes('website') || rawTab.includes('5+5')
            ? 'slots'
            : 'google';
      if (!visualGuideTabs.includes(normalizedTab)) {
        visualGuideTabs.push(normalizedTab);
      }
    } catch {
      if (!visualGuideTabs.includes('google')) {
        visualGuideTabs.push('google');
      }
    }
    return '';
  });

  // Detect if model emitted 0-1000 normalized coordinates instead of 0-100 percentages
  const usesThousandScale = parsedObjects.some((obj) => {
    const vals = [Number(obj.x), Number(obj.y), Number(obj.width), Number(obj.height)];
    return vals.some((v) => Number.isFinite(v) && v > 100 && v <= 1000);
  });
  const scaleFactor = usesThousandScale ? 0.1 : 1;

  const candidates: Array<ScreenshotMarker & { _sortStep: number }> = [];
  for (const obj of parsedObjects) {
    if (candidates.length >= MAX_MARKERS) break;
    const normalized = normalizeMarkerCandidate(
      obj,
      options.attachmentCount,
      candidates.length + 1,
      scaleFactor
    );
    if (normalized) {
      candidates.push(normalized);
    }
  }

  candidates.sort((a, b) => a._sortStep - b._sortStep);

  const markers: ScreenshotMarker[] = candidates.map(({ _sortStep: _ignored, ...rest }, idx) => ({
    ...rest,
    index: idx + 1,
  }));

  if (options.streaming) {
    cleanText = cleanText.replace(INCOMPLETE_MARKER_TAIL_RE, '');
  }

  cleanText = cleanText
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    cleanText,
    markers,
    visualScreens,
    visualGuideTabs,
  };
}
