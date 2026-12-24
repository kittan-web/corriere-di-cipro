# Corriere di Cipro

Quotidiano web indipendente in italiano dedicato alla comunità italiana residente a Cipro (**Nicosia, Limassol, Larnaca, Paphos**), con **aggiornamento automatico quotidiano** delle notizie a costo zero tramite **GitHub Actions + GitHub Pages**.

## Come funziona l'aggiornamento giornaliero

1. Ogni mattina alle **06:00 UTC (08:00 EET ora di Cipro)** parte il workflow [`.github/workflows/daily-news.yml`](.github/workflows/daily-news.yml) (puoi avviarlo anche manualmente da **Actions → Aggiorna Notizie Cipro → Run workflow**).
2. Lo script [`scripts/update-news.mjs`](scripts/update-news.mjs) scarica le ultime notizie dai feed RSS ciprioti (*Cyprus Mail*, *Philenews*, *Financial Mirror*), deduplica e classifica ogni notizia per **categoria** (*Economia, Cronaca, Immobiliare, Fisco & Burocrazia, Vita & Eventi*) e **città**.
3. Traduce e adatta le notizie in italiano:
   - **Automaticamente gratis (attivo subito):** traduzione EN → IT senza bisogno di chiavi API.
   - **Qualità redazionale potenziata (opzionale):** aggiungi un secret `GEMINI_API_KEY` in `Settings → Secrets and variables → Actions` per attivare l'adattamento giornalistico con `gemini-helium` (incluso il box *"Cosa cambia per gli italiani a Cipro"*).
4. Aggiorna [`data/news.json`](data/news.json) e fa commit su `main`, ripubblicando automaticamente il sito su GitHub Pages.
