import { NextRequest, NextResponse } from 'next/server';
import JSZip from 'jszip';
import { chunkText, type KnowledgeDocument, type KnowledgeSourceType } from '@/lib/knowledge';
import { getConfiguredModels, withTransientRetry } from '@/lib/model-config';
import { validateExternalUrl } from '@/lib/security';
import { getStore, persistStore, type StoredKnowledgeDocument } from '@/lib/zeva-store';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB limit

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function saveKnowledgeDocToStore(doc: StoredKnowledgeDocument) {
  const store = getStore();
  store.knowledgeDocs.unshift(doc);
  if (store.knowledgeDocs.length > 60) {
    store.knowledgeDocs.length = 60;
  }
  persistStore();
}

export async function GET() {
  const store = getStore();
  return NextResponse.json({
    ok: true,
    documents: store.knowledgeDocs.map((d) => ({
      id: d.id,
      title: d.title,
      sourceType: d.sourceType,
      sourceUrl: d.sourceUrl,
      license: d.license,
      attribution: d.attribution,
      enabled: d.enabled,
      charCount: d.charCount,
      chunkCount: d.chunks.length,
      addedAt: d.addedAt,
    })),
  });
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get('content-type') || '';

  // Optional JSON mode for safe SSRF-validated URL ingestion
  if (contentType.includes('application/json')) {
    let body: { url?: unknown; title?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const check = validateExternalUrl(rawUrl, { allowLoopbackHttp: false });
    if (!check.ok || !check.url) {
      return NextResponse.json(
        { error: check.error || 'Only safe public HTTPS/HTTP URLs are allowed.' },
        { status: 400 }
      );
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(check.url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'ZEVA-Knowledge-Ingest/1.0' },
      });
      clearTimeout(timer);
      if (!res.ok) {
        return NextResponse.json({ error: `Remote URL returned HTTP ${res.status}.` }, { status: 502 });
      }
      const rawText = await res.text();
      const extractedText = stripHtmlToText(rawText).slice(0, 80_000);
      if (!extractedText) {
        return NextResponse.json({ error: 'No readable text found at that URL.' }, { status: 422 });
      }
      const parsedUrl = new URL(check.url);
      const docTitle = (typeof body.title === 'string' && body.title.trim()
        ? body.title.trim()
        : parsedUrl.hostname + parsedUrl.pathname
      ).slice(0, 120);
      const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const chunks = chunkText(docId, docTitle, extractedText);
      const storedDoc: StoredKnowledgeDocument = {
        id: docId,
        title: docTitle,
        sourceType: 'url',
        sourceUrl: check.url,
        license: 'Public web reference',
        attribution: `${docTitle} — ${check.url}`,
        enabled: true,
        charCount: extractedText.length,
        addedAt: new Date().toISOString(),
        chunks,
      };
      saveKnowledgeDocToStore(storedDoc);
      return NextResponse.json({ ok: true, document: storedDoc });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message.slice(0, 180) : 'Failed to fetch URL.' },
        { status: 502 }
      );
    }
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form-data upload or JSON URL payload.' }, { status: 400 });
  }

  const file = formData.get('file');
  const titleOverride = String(formData.get('title') || '').trim();
  const sourceUrl = String(formData.get('sourceUrl') || '').trim();
  const license = String(formData.get('license') || 'User-provided / Private').trim().slice(0, 120);

  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: 'Please select a PDF, TXT, Markdown, CSV, or DOCX file.' },
      { status: 400 }
    );
  }

  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'File must be between 1 byte and 4 MB.' }, { status: 400 });
  }

  const lowerName = file.name.toLowerCase();
  let sourceType: KnowledgeSourceType | 'csv' | 'docx';
  if (lowerName.endsWith('.pdf')) sourceType = 'pdf';
  else if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) sourceType = 'md';
  else if (lowerName.endsWith('.txt')) sourceType = 'txt';
  else if (lowerName.endsWith('.csv')) sourceType = 'csv';
  else if (lowerName.endsWith('.docx')) sourceType = 'docx';
  else {
    return NextResponse.json(
      { error: 'Only .pdf, .txt, .md, .csv, and .docx files are supported.' },
      { status: 400 }
    );
  }

  const safeUrl = (() => {
    if (!sourceUrl) return '';
    try {
      const u = new URL(sourceUrl);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
    } catch {
      return '';
    }
  })();

  const docTitle = (titleOverride || file.name.replace(/\.[^.]+$/, '')).slice(0, 120);
  const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    let extractedText = '';

    if (sourceType === 'pdf') {
      const { createGeminiClient } = await import('@/lib/gemini');
      const { getPrimaryProviderKey } = await import('@/lib/zeva-vault');
      const geminiKey = getPrimaryProviderKey('gemini');
      if (!geminiKey) {
        return NextResponse.json(
          {
            error:
              'PDF extraction requires a Gemini key (Admin Vault or GEMINI_API_KEY). TXT, Markdown, CSV, DOCX, and URL ingestion work with zero API key.',
          },
          { status: 503 }
        );
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const base64 = buffer.toString('base64');
      const { textModel } = getConfiguredModels();
      const pdfClient = createGeminiClient(geminiKey.apiKey);

      const { result } = await withTransientRetry(() =>
        pdfClient.interactions.create({
          model: textModel,
          input: [
            { type: 'document', mime_type: 'application/pdf', data: base64 },
            {
              type: 'text',
              text: 'Extract all readable text faithfully from this PDF document (preserve Hindi/Devanagari and English). Do not summarize or invent content; return plain text only.',
            },
          ],
          store: false,
        })
      );
      extractedText = result.output_text?.trim() || '';
    } else if (sourceType === 'docx') {
      const buf = Buffer.from(await file.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      const xmlFile = zip.file('word/document.xml');
      if (!xmlFile) {
        return NextResponse.json({ error: 'Invalid DOCX file (missing word/document.xml).' }, { status: 422 });
      }
      const xml = await xmlFile.async('text');
      extractedText = xml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } else {
      extractedText = (await file.text()).trim();
    }

    if (!extractedText) {
      return NextResponse.json(
        { error: 'No readable text could be extracted from this file.' },
        { status: 422 }
      );
    }

    const chunks = chunkText(docId, docTitle, extractedText);
    const storedDoc: StoredKnowledgeDocument = {
      id: docId,
      title: docTitle,
      sourceType,
      sourceUrl: safeUrl,
      license,
      addedAt: new Date().toISOString(),
      enabled: true,
      attribution: safeUrl ? `${docTitle} — ${safeUrl}` : `Uploaded file: ${file.name}`,
      charCount: extractedText.length,
      chunks,
    };

    saveKnowledgeDocToStore(storedDoc);

    const compatDoc: KnowledgeDocument = {
      ...storedDoc,
      sourceType:
        storedDoc.sourceType === 'pdf' || storedDoc.sourceType === 'md' || storedDoc.sourceType === 'txt'
          ? storedDoc.sourceType
          : 'txt',
    };

    return NextResponse.json({
      ok: true,
      document: compatDoc,
      storedType: storedDoc.sourceType,
      note: 'Indexed on the server for retrieval during replies. This does not retrain the AI model.',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 200) : 'Document ingestion failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
