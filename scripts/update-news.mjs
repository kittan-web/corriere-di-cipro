#!/usr/bin/env node
/**
 * Corriere di Cipro — Aggiornamento automatico quotidiano delle notizie
 * Scarica i feed RSS delle principali testate cipriote, deduplica, classifica
 * per categoria/città e traduce in italiano (via Gemini API v1 se GEMINI_API_KEY
 * è configurata nei Secrets, altrimenti traduzione automatica gratuita).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, '../data/news.json');

const RSS_FEEDS = [
  { name: 'Cyprus Mail', url: 'https://cyprus-mail.com/feed/' },
  { name: 'Philenews', url: 'https://en.philenews.com/feed/' },
  { name: 'Financial Mirror', url: 'https://www.financialmirror.com/feed/' }
];

const MAX_ARTICLES = 10;

function decodeEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&#8217;|&#8216;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&#8212;/g, '–')
    .replace(/&#8230;/g, '…')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = xml.match(re);
  return m ? decodeEntities(m[1]) : '';
}

function parseRss(xml, sourceName) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const pubDateRaw = extractTag(block, 'pubDate');
    const desc = extractTag(block, 'description');
    const content = extractTag(block, 'content:encoded');
    if (!title || !link) continue;
    const ts = Date.parse(pubDateRaw) || Date.now();
    const cleanSummary = (desc || content || '').slice(0, 420);
    items.push({
      sourceName,
      title,
      link,
      ts,
      summary: cleanSummary,
      rawText: (content || desc || title).slice(0, 1200)
    });
  }
  return items;
}

function detectCity(text) {
  const t = text.toLowerCase();
  if (/\blimassol\b|\blemesos\b/.test(t)) return 'Limassol';
  if (/\blarnaca\b|\blarnaka\b|\baradippou\b/.test(t)) return 'Larnaca';
  if (/\bpaphos\b|\bpafos\b/.test(t)) return 'Paphos';
  if (/\bnicosia\b|\blefkosia\b/.test(t)) return 'Nicosia';
  return 'Nicosia';
}

function detectCategory(text) {
  const t = text.toLowerCase();
  if (/(property|housing|rent|real estate|land|building|apartment|mortgage|plot)/.test(t)) {
    return 'Immobiliare';
  }
  if (/(tax|non-dom|gesy|ghs|visa|permit|yellow slip|cysec|mica|regulation|ministry|digital citizen|driving licence|passport|pension|social insurance|halloumi|pdo|parliament|law)/.test(t)) {
    return 'Fisco & Burocrazia';
  }
  if (/(economy|gdp|inflation|bank|budget|surplus|debt|trade|export|investment|tourism|salary|wage|business|market|startup|tech|shipping|energy|electricity|fuel|ecb|airline|flight)/.test(t)) {
    return 'Economia';
  }
  if (!/(war|ceasefire|attack|killed|missile|trial|prison|police|arrest|court)/.test(t) &&
      /(festival|christmas|concert|theatre|theater|culture|event|food|wine|art|museum|weekend|beach|music|exhibition)/.test(t)) {
    return 'Vita & Eventi';
  }
  return 'Cronaca';
}

function isCyprusFocused(item) {
  const t = `${item.title} ${item.summary} ${item.link}`.toLowerCase();
  return /(cyprus|cypriot|nicosia|lefkosia|limassol|lemesos|larnaca|larnaka|paphos|pafos|famagusta|troodos|ayia napa|protaras|paralimni|aradippou|vasiliko|halloumi|gesy|cysec|christodoulides|erhurman|akrotiri|dhekelia|buffer zone|north)/.test(t);
}

function formatItalianDate(ts) {
  const d = new Date(ts);
  const s = d.toLocaleDateString('it-IT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Nicosia'
  });
  return s.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
}

function formatEditionDate(date = new Date()) {
  const s = date.toLocaleDateString('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Nicosia'
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function slugify(str, idx) {
  const base = str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  return `${base || 'notizia'}-${idx + 1}`;
}

async function fetchAllFeeds() {
  const all = [];
  const activeSources = [];

  for (const feed of RSS_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: {
          'User-Agent': 'CorriereDiCiproBot/1.0 (+https://github.com/kittan-web/corriere-di-cipro)',
          'Accept': 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
        },
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) {
        console.warn(`[WARN] ${feed.name} HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      const parsed = parseRss(xml, feed.name);
      console.log(`[OK] ${feed.name}: ${parsed.length} articoli`);
      if (parsed.length > 0) {
        activeSources.push(feed.name);
        all.push(...parsed);
      }
    } catch (err) {
      console.warn(`[WARN] Errore fetch ${feed.name}:`, err.message);
    }
  }

  // Prioritize Cyprus-local stories first, then newest first, and deduplicate
  all.sort((a, b) => {
    const ca = isCyprusFocused(a) ? 1 : 0;
    const cb = isCyprusFocused(b) ? 1 : 0;
    if (cb !== ca) return cb - ca;
    return b.ts - a.ts;
  });
  const seen = new Set();
  const unique = [];
  for (const item of all) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= MAX_ARTICLES) break;
  }

  return { items: unique, activeSources };
}

async function translateBatchWithGemini(items, apiKey) {
  const compactPayload = items.map((it, i) => ({
    index: i,
    source: it.sourceName,
    title: it.title,
    summary: it.summary
  }));

  const prompt = [
    'Sei il caporedattore di "Corriere di Cipro", quotidiano online in italiano per la comunità italiana residente a Cipro.',
    'Traduci e adatta in italiano giornalistico chiaro e autorevole questi articoli ciprioti.',
    'Restituisci SOLO un array JSON valido (senza markdown o testo extra) con lo stesso numero di elementi e esattamente queste chiavi per ogni oggetto:',
    '{ "index": number, "headline": string, "summary": string (max 240 caratteri), "takeaway": string ("Cosa cambia per gli italiani a Cipro", 1-2 frasi pratiche), "body": [string, string] (2 paragrafi chiari in italiano), "category": "Economia" | "Cronaca" | "Immobiliare" | "Fisco & Burocrazia" | "Vita & Eventi", "city": "Nicosia" | "Limassol" | "Larnaca" | "Paphos" }',
    '',
    'Notizie da elaborare:',
    JSON.stringify(compactPayload)
  ].join('\n');

  const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      model: 'gemini-helium',
      input: prompt,
      store: false,
      generation_config: { max_output_tokens: 4096 }
    }),
    signal: AbortSignal.timeout(45000)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data.error && data.error.message) || `Gemini HTTP ${res.status}`);
  }

  const textParts = [];
  for (const step of (data.steps || [])) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part.type === 'text' && part.text) textParts.push(part.text);
      }
    }
  }
  const rawOut = textParts.join('\n').trim();
  const jsonMatch = rawOut.match(/\[[\s\S]*\]/);
  if (!jsonMatch) throw new Error('Output Gemini non contiene un array JSON valido');
  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('Array JSON Gemini vuoto');
  return parsed;
}

async function translateFreeEnToIt(text) {
  if (!text) return '';
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=it&dt=t&q=${encodeURIComponent(text.slice(0, 600))}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return text;
    const data = await res.json();
    if (Array.isArray(data) && Array.isArray(data[0])) {
      return data[0].map(seg => seg[0]).join('').trim();
    }
  } catch (e) {
    // Graceful fallback to original text
  }
  return text;
}

function buildFallbackTakeaway(category, city) {
  switch (category) {
    case 'Economia':
      return `Aggiornamento economico rilevante per chi lavora o investe a Cipro (${city}): consulta l'articolo originale per tutti i dettagli e i dati completi.`;
    case 'Immobiliare':
      return `Novità dal mercato immobiliare cipriota con focus su ${city}: utile per chi sta valutando affitto o acquisto casa sull'isola.`;
    case 'Fisco & Burocrazia':
      return `Comunicazione istituzionale o normativa da monitorare per i residenti italiani a Cipro (${city}).`;
    case 'Vita & Eventi':
      return `Spunto utile per il tempo libero e la vita quotidiana della comunità italiana tra ${city} e il resto dell'isola.`;
    default:
      return `Notizia di cronaca locale da ${city} riportata dalle testate cipriote nella rassegna quotidiana.`;
  }
}

async function main() {
  console.log('Avvio aggiornamento quotidiano Corriere di Cipro...');
  const { items, activeSources } = await fetchAllFeeds();

  if (items.length === 0) {
    console.warn('Nessun articolo recuperato dai feed RSS: mantengo data/news.json esistente.');
    process.exit(0);
  }

  let articles = [];
  let translationMode = 'Traduzione automatica giornaliera (RSS)';
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (geminiKey.length >= 10) {
    try {
      console.log('Uso Gemini API v1 (gemini-helium) per adattamento giornalistico in italiano...');
      const adapted = await translateBatchWithGemini(items, geminiKey);
      const byIdx = new Map(adapted.map(a => [a.index, a]));
      articles = items.map((it, idx) => {
        const ai = byIdx.get(idx) || {};
        const cat = ai.category || detectCategory(`${it.title} ${it.summary}`);
        const city = ai.city || detectCity(`${it.title} ${it.summary}`);
        const headline = ai.headline || it.title;
        const summary = ai.summary || it.summary || it.title;
        const body = Array.isArray(ai.body) && ai.body.length > 0 ? ai.body : [summary];
        return {
          id: slugify(headline, idx),
          lead: idx === 0,
          category: cat,
          city,
          date: formatItalianDate(it.ts),
          readMin: Math.max(2, Math.ceil(body.join(' ').length / 750)),
          author: `Redazione · via ${it.sourceName}`,
          sourceName: it.sourceName,
          sourceUrl: it.link,
          headline,
          summary,
          takeaway: ai.takeaway || buildFallbackTakeaway(cat, city),
          body
        };
      });
      translationMode = 'Gemini AI (gemini-helium) + RSS Ciprioti';
    } catch (err) {
      console.warn('[WARN] Gemini fallback su traduzione automatica gratuita:', err.message);
    }
  }

  if (articles.length === 0) {
    console.log('Traduzione automatica gratuita EN → IT dei feed RSS...');
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const cat = detectCategory(`${it.title} ${it.summary}`);
      const city = detectCity(`${it.title} ${it.summary}`);
      const [headlineIt, summaryIt] = await Promise.all([
        translateFreeEnToIt(it.title),
        translateFreeEnToIt(it.summary || it.title)
      ]);
      articles.push({
        id: slugify(headlineIt || it.title, idx),
        lead: idx === 0,
        category: cat,
        city,
        date: formatItalianDate(it.ts),
        readMin: 2,
        author: `Rassegna Stampa · via ${it.sourceName}`,
        sourceName: it.sourceName,
        sourceUrl: it.link,
        headline: headlineIt || it.title,
        summary: summaryIt || it.summary || it.title,
        takeaway: buildFallbackTakeaway(cat, city),
        body: [
          summaryIt || it.summary || it.title,
          `Notizia selezionata automaticamente dalla rassegna quotidiana di ${it.sourceName}. Usa il collegamento "Apri fonte originale" in alto per leggere il testo completo sul portale cipriota.`
        ]
      });
    }
  }

  const output = {
    updatedAt: new Date().toISOString(),
    editionDate: formatEditionDate(new Date()),
    translationMode,
    sources: activeSources,
    articles
  };

  await fs.mkdir(path.dirname(DATA_PATH), { recursive: true });
  await fs.writeFile(DATA_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Salvati ${articles.length} articoli in data/news.json (${translationMode}).`);
}

main().catch((err) => {
  console.error('Errore fatale update-news:', err);
  process.exit(1);
});
