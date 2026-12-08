# Table CSS Matcher

Design image + HTML upload karo -> same image jevu CSS wali HTML male.

## Rules (server automatic check kare chhe)
- Text, dynamic fields ({{x}}, <?php ?>, {$x}, ${x} vagere), id/name/value/href/src ane tag structure **change nathi thatu**. Change thay to result reject kari ne model ne fari try karave chhe.
- Structure change jaruri hoy to **permission** mange (checkbox).
- Layout table-only. `body{margin:0;padding:0}`. Main table = tame aapo e width, andar badhu % ma.

## Keys (Vercel ma)
Settings -> Environment Variables:
- `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY` (je joie e). Ghani keys: `key1,key2`.
- `ACCESS_PASSWORD` (page par ek var lakhvo padse).
Keys page ma kyay add nathi karvani. Page par fakt provider, model ane order select karvanu.

## Auto switch
Limit/error aave to e j request ma bija key/provider par switch thay, conversation jya hati tya thi aagal chale.

## Local run
`vercel dev` (`.env.local` ma keys). `.env.local` GitHub ma push na karo.
