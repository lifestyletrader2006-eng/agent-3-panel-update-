import { NextRequest, NextResponse } from 'next/server';
import { runBrainTask } from '@/lib/zeva-orchestrator';

type DocFormat = 'article_md' | 'document_txt' | 'table_csv' | 'chart_svg';

export async function POST(req: NextRequest) {
  let body: { prompt?: unknown; format?: unknown; language?: unknown };
  try {
    body = (await req.json()) as { prompt?: unknown; format?: unknown; language?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const format: DocFormat =
    body.format === 'table_csv' || body.format === 'chart_svg' || body.format === 'document_txt'
      ? body.format
      : 'article_md';
  const lang = body.language === 'en' ? 'English' : 'Hindi (Devanagari) with clear headings';

  if (!prompt || prompt.length > 1000) {
    return NextResponse.json(
      { error: 'Please provide a topic/description between 1 and 1000 characters.' },
      { status: 400 }
    );
  }

  const instructionMap: Record<DocFormat, { ext: string; mime: string; rule: string }> = {
    article_md: {
      ext: 'md',
      mime: 'text/markdown',
      rule: `Write a well-structured Markdown article in ${lang} with title, overview, key sections, and bullet takeaways.`,
    },
    document_txt: {
      ext: 'txt',
      mime: 'text/plain',
      rule: `Write a clean plain-text document in ${lang} ready to open in Notepad.`,
    },
    table_csv: {
      ext: 'csv',
      mime: 'text/csv',
      rule: `Return ONLY valid CSV rows with header row and realistic structured columns (no markdown fences, no commentary). Language: ${lang}.`,
    },
    chart_svg: {
      ext: 'svg',
      mime: 'image/svg+xml',
      rule: 'Return ONLY a clean, valid standalone <svg viewBox="0 0 800 450" xmlns="http://www.w3.org/2000/svg">...</svg> bar/line chart with dark navy background (#081226), crisp blue/cyan bars (#2563EB/#38BDF8), legible white labels, axis lines, title, and numeric values. No scripts, no event handlers, no markdown fences.',
    },
  };

  const spec = instructionMap[format];

  const brainRes = await runBrainTask({
    task: 'document_creation',
    systemInstruction: spec.rule,
    userPrompt: prompt,
  });

  if (!brainRes.ok || !brainRes.text) {
    return NextResponse.json(
      { error: brainRes.error || 'No configured AI provider could generate this document.' },
      { status: 503 }
    );
  }

  let content = brainRes.text.trim();
  if (format === 'table_csv' || format === 'chart_svg') {
    content = content.replace(/^```[a-z]*\n?/i, '').replace(/```$/i, '').trim();
  }

  if (format === 'chart_svg') {
    if (!content.startsWith('<svg') || /<script|on\w+\s*=/i.test(content)) {
      return NextResponse.json(
        { error: 'Generated chart failed safety validation. Try again with a simpler prompt.' },
        { status: 422 }
      );
    }
  }

  const slug =
    prompt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'zeva_document';
  const filename = `${slug}.${spec.ext}`;

  return NextResponse.json(
    {
      ok: true,
      format,
      filename,
      mimeType: spec.mime,
      content,
      providerId: brainRes.providerId,
      modelUsed: `${brainRes.providerId}:${brainRes.model}`,
    },
    { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
  );
}
