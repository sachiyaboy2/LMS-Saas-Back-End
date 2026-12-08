# ZAVLEA V7.1 upgrade report

Base project: `F:\Project\LMS\V7`. The release is a separate upgrade copy. The original folder and configured MongoDB and Supabase projects were left in place. The ZIPs contain source, environment examples, the frontend build and the startup instructions.

## Student account සහ academy access

එකම email සහ password එකෙන් student කෙනෙකුට academy කිහිපයකට join වෙන්න පුළුවන්. දෙවැනි academy එකේ registration link එකෙන් **Sign in to join this academy** තෝරලා **Request access** submit කරන්න. **My academies** එකෙන් pending සහ approved memberships බලන්නත් academy අතර මාරු වෙන්නත් පුළුවන්. එක academy එකක approval එක තවත් academy එකකට බලපාන්නේ නැහැ. Courses, enrollments, payments සහ academic profile එක ඒ ඒ academy එකට අදාළයි.

- ලියාපදිංචි වෙලා ඉන්න academy එකකට දෙවැනි membership එකක් හැදීම වැළැක්වෙනවා. Plan එකේ student limit එක අලුත් membership වලටත් අදාළයි.
- Pending academy එකක status page එකෙන් අනිත් memberships වලට මාරු වෙන්න පුළුවන්. නොදන්නා academy එකකට switch කිරීම server එක ප්‍රතික්ෂේප කරනවා.
- Password එක මාරු කළාම ඒ account එකේ පරණ sessions අවලංගු වෙනවා. වෙනත් tab එකක පරණ academy එකට අදාළ page එකකින් request එකක් යැවුවොත් page එක reload කරන්න කියලා පෙන්වනවා.
- Sign-in email එක academy එකකින් වෙනස් කරන්න බැරි විදිහට සැකසුවා. Teacher ට නම, contact, school, exam details සහ identity details තම academy එක තුළ තවදුරටත් edit කරන්න පුළුවන්.

## Runtime fixes

| ලක්ෂණය | හේතුව සහ වෙනස |
| --- | --- |
| `Unable to find the session to touch` | Logout හෝ session මාරු කිරීමක් අතරතුර පරණ request එකකින් දැනට මකා ඇති session එක refresh කරන්න හැදුවා. ඒ විශේෂ අවස්ථාවේ session එක නැවත සාදන්නේ නැතුව request එක ඉවර කරනවා. Database errors සාමාන්‍ය විදිහට report වෙනවා. |
| `ERR_HTTP_HEADERS_SENT` | Express response එක යවලා තිබුණොත් error handler එකෙන් තවත් JSON response එකක් ලියන්නේ නැහැ. සාමාන්‍ය reads වලින් පරණ session cookie එක නැවත browser එකට යැවීමත් අයින් කළා. සාමාන්‍ය sign-in cookie එක පැය අටකින් කල් ඉකුත් වෙනවා. |
| Vite `ECONNREFUSED` / `ECONNRESET` | Root `npm run dev` එක API readiness check එක pass වුණාම Vite පටන් ගන්නවා. API එක අතරමඟ නතර වුණොත් frontend එකට 503 සහ පැහැදිලි message එකක් ලැබෙනවා. ලිවීමේ request එකක් කැඩුණොත් නැවත submit කරන්න කලින් status බලන්න කියනවා. API ඇත්තටම නතර කළ විට Vite console එකේ connection log එක පෙන්විය හැක. |
| Course lesson count එක හා ඇත්ත access එක වෙනස් වීම | Course cards සහ details වල lesson counts දෙකටම allowed grade සහ publish time filter එක යෙදුවා. |
| Signup form එකේ exam year සහ platform settings අතර වෙනස | Form එක platform එක configure කරලා තියෙන exam-year range එකම පෙන්වනවා. API එක unavailable නම් retry action එකක් පෙන්වනවා. |

## Tailwind interface

- Homepage එක, product preview එක සහ mobile menu එක අලුත් කළා. Sign in label එක desktop button එකේ මැදට සකස් කළා.
- Student workspace එකට **My academies** screen එක සහ active academy එකේ cohort details ඇතුළත් panel එකක් එකතු කළා. Portal cards, navigation, search, form spacing සහ small-screen grids ද හදාගත්තා.
- Teacher courses page එකට title, subject සහ exam year search එකක් සහ course draft form එක පැහැදිලිව වෙන් කරලා දුන්නා.
- English සහ Sinhala fonts frontend bundle එකෙන්ම සේවය කරනවා. Google Fonts request එකක් නිසා page එක රැඳී සිටීම අයින් කළා.
- React Router dependency එක fixed release එකකට update කළා. Package check එකේ frontend සහ backend production dependencies වල vulnerabilities report වුණේ 0 යි.

## Verification

- Vite production build සහ Node source checks pass.
- Backend tests 57ක් pass. ඒ අතර existing account සහ course එක තියාගෙන academy තුනකට එකම login එක භාවිතා කිරීම, migration එක දෙවැනි වතාවට run කිරීම, pending/approved access, password update, tenant isolation සහ deleted-session touch check ඇතුළත්.
- Chrome එකෙන් 320, 390, 768, 1024 සහ 1440 px homepage check කළා. Student signup-to-join flow එක, pending academy එකෙන් approved academy එකට මාරු වීම, teacher course search සහ teacher/admin portal layout පරීක්ෂා කළා.
- API එක disconnected කර GET සහ POST දෙකම JSON 503 response එකක් දෙන බව check කළා.
- Tests සඳහා disposable MongoDB එකක් සහ local storage adapter එකක් භාවිතා කළා. ඔබේ live MongoDB එකට migration එක තවම run කරලා නැහැ. Supabase bucket settings සහ real upload එක ඔබේ environment එකෙන් verify කරන්න `npm run check:storage --prefix server` භාවිතා කරන්න.

## Install සහ existing data upgrade

ZIP දෙකම එකම අලුත් folder එකකට extract කරන්න. MongoDB backup එකක් අරගෙන පරණ API එක stop කරලා existing `server/.env` file එක අලුත් `server` folder එකට copy කරන්න. Node.js 22+ භාවිතා කරන්න.

```powershell
npm ci --prefix server
npm ci --prefix web
npm run migrate --prefix server
npm run dev
```

Migration 004 එක අලුත් indexes හදලා පරණ email-only index එක ඉවත් කරනවා. Existing accounts, student IDs, password hashes සහ enrollment data ඒ විදිහටම තියෙනවා. MongoDB URI එක දැනට භාවිතා කරන database එකටම point වෙන්න ඕන. `START-HERE.md` එකේ local MongoDB files, Supabase සහ separate startup ගැන steps තියෙනවා. දෙකම run වුණාම [local app එක අරින්න](http://localhost:5173).

Technical references. [Tailwind CSS with Vite](https://tailwindcss.com/docs/installation/using-vite) · [Express error handling](https://expressjs.com/en/guide/error-handling/)
