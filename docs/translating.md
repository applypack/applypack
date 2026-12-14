# Translating the interface

ApplyPack's interface is written in English and translated from it
([ADR 0061](./adr/0061-the-interface-speaks-several-languages.md)). This page
is for anyone who corrects a wording or adds a language, a later coding
session included: where the words live, how a message is written, and the
terms each language uses.

## What is translated

Everything the code writes for a person: menus, pages, buttons, messages,
the lines a page writes while you edit or wait, the explanations the code
builds (why a score is what it is, why a posting was turned away) and the
Telegram and Discord messages, which follow the language you chose.

Not translated, on purpose:

- anything an AI model writes (a verdict, a suggestion, a review, a
  verification) and the prompts that ask for it;
- your resume, your cover letter and the clean version of a resume;
- a posting's title, company and place, which stay as posted;
- logs, command-line output, CSV values;
- the applicant notice in employer mode, which is a legal text.

## Where the words live

One file per language in `src/i18n/catalog/`: `en.json` is the source,
the others are named by their code: `uk.json` (Ukrainian, ready) and, in
beta, `es.json` (Spanish), `fr.json` (French), `de.json` (German),
`pl.json` (Polish) and `pt.json` (Portuguese as Brazil writes it). A line is a key and its
message:

```json
"ui.removeFilter": "Remove filter: {label}",
```

To correct a wording, change the message in your language's file and open a
pull request. A key under `browser.` is also read by the page's own scripts:
after changing one in `en.json`, run `npm run i18n:browser` (it rewrites
`src/web/public/i18n-en.mjs`) and copy that file into `site/public/demo/`;
the tests say so if you forget. Never change a key, and never translate what is inside
`{braces}` or `<tags>`. `npm test` checks every file against `en.json`: the
same keys, the same `{arguments}` and `<tags>`, and every plural in the forms
your language has.

The languages and where each stands are listed in `src/i18n/locale.ts`:

| Stage | Meaning |
| --- | --- |
| ready | In the switcher. Read by a person who speaks it. |
| beta | In the switcher, labelled "beta": translated by machine from this glossary, not yet read by a native speaker. |
| unfinished | Only under Settings → General → Language → "Unfinished languages": some pages still read in English. |

## How a message is written

| You write | It means |
| --- | --- |
| `{name}` | A value put in as it is. Move it where your grammar wants it. |
| `{n, number}` | A number in your language's grouping (`1,200` / `1 200`). |
| `{n, plural, one {# job} other {# jobs}}` | One branch per plural form of your language; `#` is the number. `=0 {…}` matches zero exactly. |
| `{kind, select, pdf {…} other {…}}` | One branch per value. Keep the branch names. |
| `<link>words</link>` | An inline element (a link, bold). Translate the words, keep the tag, put it where it belongs in your sentence. |
| `'{'` `'}'` `'<'` `'#'` | The character itself. An apostrophe in a word (`don't`, `l'offre`, `обов'язкове`) is written plainly. |

Plural forms per language, as the tests require them:

| Language | Forms |
| --- | --- |
| English, German, Hindi | `one`, `other` |
| Spanish, French, Portuguese | `one`, `many`, `other` (`many` is for millions: "1 000 000 de …") |
| Ukrainian | `one` (1, 21), `few` (2–4, 22), `many` (5–20), `other` (1,5) |
| Polish | `one` (1 only), `few` (2–4, 22), `many` (0, 5–21), `other` (1,5) |

A sentence is one message. Do not build one from pieces: a word that is a
label in one place and the middle of a sentence in another needs two
messages, because most languages decline it.

## Voice

Plain and direct, as the English is: say what happened, what it means and
what to do next. No exclamation marks, no marketing words, no "please" on a
button. Sentence case everywhere: "Tailor resume", not "Tailor Resume".

| Language | Address | Notes |
| --- | --- | --- |
| English | you | The source. |
| Ukrainian | ви (lowercase) | Buttons are infinitives: «Зберегти», «Порівняти». Quotation marks «…». "AI" is «ШІ». Units: с, хв, год, дн. |
| German | du | Buttons are infinitives: „Speichern“. Gender-neutral plurals where one exists („Bewerbende“). "AI" is „KI“. |
| Spanish | tú, never vosotros | Neutral, readable in Spain and Latin America alike: «solicitud», not «postulación» or «candidatura». "AI" is «IA». |
| French | vous | Buttons are infinitives: « Enregistrer ». A narrow no-break space before `:`, `;`, `?`, `!` and inside « ». "AI" is « IA ». |
| Polish | ty (lowercase) | Buttons are imperatives: „Zapisz”, „Porównaj”. Quotation marks „…”. No gendered past tense addressed to the reader („zrobiłeś”): reword. "AI" stays „AI”. |
| Portuguese | você | As Brazil writes it: “arquivo”, “tela”, “salvar”, never “ficheiro”, “ecrã”, “guardar”. Buttons are infinitives: "Salvar". Quotation marks “…”. "AI" is "IA". |
| Hindi | आप | Everyday tech loanwords stay loanwords, in Devanagari: रेज़्यूमे, अलर्ट, सेटिंग्स. Latin digits. |

Always in Latin script, never translated or transliterated: "ApplyPack";
technology names (PHP, Node.js, PostgreSQL, Docker); vendors and services
(Greenhouse, Telegram, Discord, GitHub, Ollama); model and engine names
(Claude, Gemini, Opus 5); file formats and commands (`.docx`, PDF, CSV,
`npm start`); environment variable names.

Dates, numbers, weekday and country names are not in the catalog at all: the
code asks the language for them (`src/i18n/format.ts`), in Latin digits.

## Glossary

One term, one translation, everywhere. English and Ukrainian are read by the
project's owner. The German, Spanish, French, Polish and Portuguese columns
are what their machine translation was held to, and the Hindi column is the
starting point for one; a native speaker's correction replaces a row here
first and the catalog second.

| English | Ukrainian | German | Spanish | French | Polish | Portuguese | Hindi |
| --- | --- | --- | --- | --- | --- | --- | --- |
| job, posting | вакансія | Stelle, Stellenanzeige | oferta | offre | oferta (the ad itself where needed: ogłoszenie) | vaga (the ad itself where needed: anúncio) | नौकरी, जॉब पोस्टिंग |
| application | заявка | Bewerbung | solicitud | candidature | aplikacja | candidatura | आवेदन |
| to apply | подати заявку | sich bewerben | solicitar | postuler | aplikować | candidatar-se | आवेदन करना |
| resume | резюме | Lebenslauf | currículum | CV | CV | currículo | रेज़्यूमे |
| cover letter | супровідний лист | Anschreiben | carta de presentación | lettre de motivation | list motywacyjny | carta de apresentação | कवर लेटर |
| search (a saved one) | пошук | Suche | búsqueda | recherche | wyszukiwanie | busca | खोज |
| fit (a posting's score against your search; "Fits your search") | відповідність (column header: «Оцінка») | Passung | compatibilidad (column header: «Compat.») | adéquation (column header: « Adéq. ») | dopasowanie (column header: „Dopas.”) | compatibilidade (column header: “Compat.”) | फ़िट |
| resume score (your resume against one posting; never "match score") | оцінка резюме | Lebenslauf-Score | puntuación del currículum (tab: «Puntuación del CV») | score du CV | ocena CV | pontuação do currículo (tab: “Pontuação do CV”) | रेज़्यूमे स्कोर |
| match (a job that fits) | збіг | Treffer | coincidencia | correspondance | trafienie | correspondência | मैच |
| alert | сповіщення | Benachrichtigung | alerta | alerte | powiadomienie | alerta | अलर्ट |
| digest | дайджест | Zusammenfassung | resumen | récapitulatif | podsumowanie | resumo | सारांश |
| source | джерело | Quelle | fuente | source | źródło | fonte | स्रोत |
| company | компанія | Unternehmen | empresa | entreprise | firma | empresa | कंपनी |
| watchlist | список стеження | Beobachtungsliste | lista de seguimiento | liste de suivi | lista obserwowanych | lista de acompanhamento | वॉचलिस्ट |
| to mute (a company) | приховати | stummschalten | silenciar | masquer | wyciszyć | silenciar | म्यूट करना |
| run (of a job) | запуск | Durchlauf | ejecución | exécution | przebieg | execução | रन |
| to fetch (jobs) | зібрати | abrufen | obtener | récupérer | pobrać | coletar (never “buscar” — that word is the search) | लाना |
| to tailor (a resume) | адаптувати | anpassen | adaptar | adapter | dostosować (never „dopasować” — that word is the fit) | adaptar | अनुकूल बनाना |
| to compare | порівняти | vergleichen | comparar | comparer | porównać | comparar | तुलना करना |
| keyword | ключове слово | Schlüsselwort | palabra clave | mot-clé | słowo kluczowe | palavra-chave | कीवर्ड |
| must-have | обов'язкове | Muss-Kriterium | imprescindible | indispensable | wymagane | obrigatório | अनिवार्य |
| nice-to-have | бажане | wünschenswert | deseable | souhaité | mile widziane | desejável | वांछनीय |
| suggestion | пропозиція | Vorschlag | sugerencia | suggestion | sugestia | sugestão | सुझाव |
| screening | скринінг | Screening | preselección | présélection | screening | triagem | स्क्रीनिंग |
| applicant | кандидат | Bewerbende | candidato | candidat | kandydat | candidato | आवेदक |
| criterion | критерій | Kriterium | criterio | critère | kryterium | critério | मानदंड |
| AI engine | рушій ШІ | KI-Engine | motor de IA | moteur d'IA | silnik AI | motor de IA | AI इंजन |
| model | модель | Modell | modelo | modèle | model | modelo | मॉडल |
| settings | налаштування | Einstellungen | configuración | paramètres | ustawienia | configurações | सेटिंग्स |
| schedule | розклад | Zeitplan | horario | horaires | harmonogram | horários | शेड्यूल |
| pipeline (the fetching) | збір вакансій | Abruf | recopilación | collecte | pobieranie ofert | coleta de vagas | संग्रह |
| Fetch now | Зібрати зараз | Jetzt abrufen | Obtener ahora | Récupérer maintenant | Pobierz teraz | Coletar agora | अभी लाएँ |
| must-have condition (a gate: a requirement that must hold; "Gate" only as a screening criterion's mode) | обов'язкова умова | Muss-Bedingung | requisito excluyente | condition éliminatoire | warunek konieczny | requisito eliminatório | अनिवार्य शर्त |
| fit threshold | поріг відповідності | Passungsschwelle | umbral de compatibilidad | seuil d'adéquation | próg dopasowania | limite de compatibilidade | फ़िट सीमा |
| to score / scored / unscored | оцінити / оцінено / без оцінки | bewerten / bewertet / unbewertet | puntuar / puntuada / sin puntuar | noter / notée / non notée | ocenić / oceniona / bez oceny | pontuar / pontuada / sem pontuação | स्कोर करना / स्कोर किया गया / बिना स्कोर |
| dismissed | відхилено | verworfen | descartada | écartée | odrzucona | descartada | खारिज |
| stage (a board column) | етап | Phase | etapa | étape | etap | etapa | चरण |
| comparison (resume with a posting) | порівняння | Vergleich | comparación | comparaison | porównanie | comparação | तुलना |
| search funnel | воронка пошуку | Suchtrichter | embudo de búsqueda | entonnoir de recherche | lejek wyszukiwania | funil de busca | खोज फ़नल |
| remote / hybrid / on-site | віддалено / гібридно / в офісі | Remote / Hybrid / vor Ort | remoto / híbrido / presencial | télétravail / hybride / sur site | zdalnie / hybrydowo / stacjonarnie | remoto / híbrido / presencial | रिमोट / हाइब्रिड / ऑन-साइट |

The menu:

| English | Ukrainian | German | Spanish | French | Polish | Portuguese | Hindi |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Overview | Огляд | Übersicht | Vista general | Vue d'ensemble | Przegląd | Visão geral | ओवरव्यू |
| Jobs | Вакансії | Stellen | Ofertas | Offres | Oferty | Vagas | नौकरियाँ |
| Applications | Заявки | Bewerbungen | Solicitudes | Candidatures | Aplikacje | Candidaturas | आवेदन |
| Resumes | Резюме | Lebensläufe | Currículums | CV | CV | Currículos | रेज़्यूमे |
| Tailor resume | Адаптувати резюме | Lebenslauf anpassen | Adaptar currículum | Adapter le CV | Dostosuj CV | Adaptar currículo | रेज़्यूमे अनुकूल बनाएँ |
| Cover letter | Супровідний лист | Anschreiben | Carta de presentación | Lettre de motivation | List motywacyjny | Carta de apresentação | कवर लेटर |
| Companies | Компанії | Unternehmen | Empresas | Entreprises | Firmy | Empresas | कंपनियाँ |
| Discovery | Знахідки | Entdeckungen | Descubrimiento | Découverte | Odkrycia | Descobertas | डिस्कवरी |
| Runs | Запуски | Durchläufe | Ejecuciones | Exécutions | Przebiegi | Execuções | रन |
| Screening | Скринінг | Screening | Preselección | Présélection | Screening | Triagem | स्क्रीनिंग |
| Settings | Налаштування | Einstellungen | Configuración | Paramètres | Ustawienia | Configurações | सेटिंग्स |

A job's status:

| English | Ukrainian | German | Spanish | French | Polish | Portuguese | Hindi |
| --- | --- | --- | --- | --- | --- | --- | --- |
| New | Нова | Neu | Nueva | Nouvelle | Nowa | Nova | नया |
| Alerted | Сповіщено | Gemeldet | Avisada | Signalée | Powiadomiono | Alertada | अलर्ट भेजा गया |
| Applied | Подано | Beworben | Solicitada | Candidature envoyée | Zaaplikowano | Candidatura enviada | आवेदन किया |
| Saved | Збережено | Gespeichert | Guardada | Enregistrée | Zapisana | Salva | सहेजा गया |
| Dismissed | Відхилено | Verworfen | Descartada | Écartée | Odrzucona | Descartada | खारिज |

## Spanish and French: terms settled while translating

The catalogs were translated in pieces and then held to one term list. These
are the choices the glossary above did not make; a correction replaces the
row here first, then every message that uses it.

| English | Spanish | French |
| --- | --- | --- |
| board (a company's list of openings) | portal (de empleo) | job board |
| job boards (the aggregators, as a group) | portales de empleo | sites d'emploi |
| setup (the first-run wizard) | configuración inicial ("configuración" alone is Settings) | configuration |
| to upload | subir | importer |
| to scan (a resume) | analizar | analyser |
| watched (a company) | en seguimiento | suivie |
| stale application | solicitud estancada | candidature au point mort |
| Ghosted (board column) | Sin respuesta | Sans nouvelles |
| Onsite (board column) | Entrevista presencial | Entretien sur site |
| application pack | paquete de solicitud | dossier de candidature |
| summary (resume section) | perfil profesional | résumé |
| digest (daily recap) | resumen diario | récapitulatif |
| score (noun) | puntuación | score |
| token | token | token |
| request (HTTP, an engine call) | petición | requête |
| Is it real? (tab) | ¿Es real? | Est-elle réelle ? |
| To interview / On hold / Declined | Para entrevista / En espera / Descartado | À convoquer / En attente / Écarté |
| scorecard | ficha de evaluación | fiche d'évaluation |
| redaction | anonimización | anonymisation |
| criterion mode Gate / Scored / Note (a pill) | Excluyente / Puntuado / Nota | Éliminatoire / Noté / Remarque |

Known clashes a native reader may want to settle: Spanish "seguimiento" is a
watched company, application tracking and the follow-up reminder at once;
French "importer" is both uploading a resume and importing a file of jobs, and
"dossier" is both a folder and an application pack.

## German, Polish and Portuguese: terms settled while translating

Translated the same way as Spanish and French (2026-12), and held to this
list afterwards. Portuguese is written as Brazil writes it.

| English | German | Polish | Portuguese |
| --- | --- | --- | --- |
| board (a company's list of openings) | Karriereseite | strona kariery | página de vagas |
| job boards (the aggregators, as a group) | Jobbörsen | portale z ofertami | sites de vagas |
| setup (the first-run wizard) | Einrichtung | konfiguracja początkowa („ustawienia” alone is Settings) | configuração inicial (“configurações” alone is Settings) |
| to upload | hochladen | przesłać | enviar |
| to scan (a resume) | analysieren | przeanalizować | analisar |
| watched (a company) | beobachtet | obserwowana | acompanhada |
| to unmute | Stummschaltung aufheben | cofnąć wyciszenie | reativar |
| stale application | ruhende Bewerbung | aplikacja bez odzewu | candidatura parada |
| Ghosted (board column) | Keine Rückmeldung | Brak odpowiedzi | Sem resposta |
| Onsite (board column) | Vor-Ort-Gespräch | Rozmowa na miejscu | Entrevista presencial |
| application pack | Bewerbungspaket | pakiet aplikacyjny | pacote de candidatura |
| starter pack | Starterpaket | pakiet startowy | pacote inicial |
| summary (resume section) | Profil | podsumowanie zawodowe | resumo profissional |
| bullet (a line of a resume) | Stichpunkt | punkt | tópico |
| skills line | Skills-Zeile | linia umiejętności | linha de habilidades |
| core stack | Kern-Stack | główny stos | stack principal |
| score (noun) | Score | ocena (a number on a page: „wynik”) | pontuação |
| to re-classify | neu bewerten | ocenić ponownie | reclassificar |
| tick (one beat of the hourly search) | Abruf | cykl | ciclo |
| fallback (an engine behind another) | Reserve | silnik awaryjny | reserva |
| call (to a model) | Aufruf | wywołanie | chamada |
| request (HTTP) | Anfrage | żądanie | requisição |
| context window | Kontextfenster | okno kontekstu | janela de contexto |
| Is it real? (tab) | Ist sie echt? | Czy jest prawdziwa? | É real? |
| ghost posting | Geisteranzeige | oferta-widmo | vaga fantasma |
| red flags | Warnzeichen | sygnały ostrzegawcze | sinais de alerta |
| rubric | Bewertungsraster | kryteria oceny | critérios de avaliação |
| scorecard | Bewertungsbogen | karta oceny | ficha de avaliação |
| redaction | Anonymisierung | anonimizacja | anonimização |
| Held for a look | Zur Durchsicht zurückgehalten | Odłożony do sprawdzenia | Retido para revisão |
| Priority to talk to / Ask first | Zuerst ansprechen / Erst nachfragen | Priorytet do rozmowy / Najpierw zapytaj | Prioridade para conversar / Perguntar primeiro |
| To interview / On hold / Declined | Zum Gespräch / Zurückgestellt / Abgelehnt | Na rozmowę / Wstrzymany / Odrzucony | Para entrevista / Em espera / Recusado |
| criterion mode Gate / Scored / Note (a pill) | Muss / Bewertet / Notiz | Warunek / Oceniane / Notatka | Eliminatório / Pontuado / Nota |
| billed / covered by your plan / local | abgerechnet / im Abo enthalten / lokal | płatne / w ramach planu / lokalne | cobrado / coberto pelo seu plano / local |

Known clashes a native reader may want to settle: Polish „oferta” is a job
and a posting, and „ogłoszenie” stands in where the text of the ad is meant;
Portuguese “vaga” and “anúncio” divide the same way; German keeps „Stelle“
for the job and „Stellenanzeige“ for the ad. A sentence that ends in a date
carries no full stop of its own where the language's short date already ends
in one (German „17. Jan.“, Portuguese “17 de jan.”).

## Adding a language

1. Add its row to `LOCALES` in `src/i18n/locale.ts` (its own name, the
   `Intl` tag with Latin digits, the stage) and its file to
   `src/i18n/catalog/`, imported in `src/i18n/catalog.ts`.
2. Translate every key, by this glossary. `npm test` names what is missing.
3. A script the bundled fonts do not cover needs a face of its own in
   `src/web/tailwind.css` (`unicode-range`, self-hosted, an open licence).
4. Look at every page in it: a word twice the length of the English one must
   not be cut off.
