# Table CSS Matcher

Design image + HTML upload karo -> same image jevu CSS wali HTML male.

## Rules (tool automatic check kare chhe)
- Text, dynamic fields ({{x}}, <?php ?>, {$x}, ${x} vagere), id/name/value/href/src ane tag structure **change nathi thatu**.
  Jo model e change kare to server e result reject kari ne model ne fari try karave chhe.
- Structure change jaruri hoy to **permission** mange (checkbox).
- Layout table-only (flex / grid / float nahi).
- `body{margin:0;padding:0}` hamesha.
- Tame je width aapo (e.g. 780) e main table ne male; andar na badha elements ni width % ma.

## Local run
```
npm i -g vercel
npm install
vercel dev
```
`.env` ma `GEMINI_API_KEY=...` rakho (Google AI Studio mathi key male). Anthropic vaparvu hoy to `ANTHROPIC_API_KEY`. `.env.example` jovo.

## Deploy (GitHub -> Vercel)
1. Zip extract karo, GitHub repo ma push karo.
2. Vercel -> Add New Project -> e repo import karo (Framework: **Other**, build command khali).
3. Settings -> Environment Variables -> `GEMINI_API_KEY` (ke `ANTHROPIC_API_KEY`) add karo -> Redeploy. Model badalvu hoy to `GEMINI_MODEL`.

Note: Vercel Hobby plan ma function limit 60 sec chhe. Bahu moti HTML hoy to nani karine try karo.

## Multiple API keys + auto switch
- Page par **AI providers** ma Gemini / Mistral / Anthropic ni ketli pan keys add karo (ek j provider ni ghani keys pan chale).
- Upar wali enabled key = primary. ▲▼ thi order badlo.
- **Auto-switch** on hoy to task chalu hoy ane limit/error aave tyare e j request ma bija AI par switch thay ane conversation jya hati tya thi aagal chale (fari thi shuru nahi).
- Je AI ni limit puri thai e 60 sec mate skip thay chhe, ane result ni upar "Used: ..." dekhay chhe.
- Keys browser ma (localStorage) save thay chhe. Server par save nathi thati.
- Public site hoy to Vercel ma `ACCESS_PASSWORD` set karo ane page ma e j password lakho, nahi to koi pan tamari server env key vapari shake.
