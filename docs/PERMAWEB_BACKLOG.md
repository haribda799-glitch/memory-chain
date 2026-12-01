# Memory Chain — Arweave Permaweb Backlog

Единый реестр багов, визуальных недочётов и доработок для пакетного релиза в Arweave Permaweb (во избежание лишних трат кредитов и ожидания TTL при обновлении ArNS-записи).

- **Добавление новой задачи (без изменения кода):** слэш-команда `/bug` (`.agent/workflows/bug.md`)
- **Пакетное исправление и подготовка билда:** слэш-команда `/fix-backlog` (`.agent/workflows/fix-backlog.md`)

---

## Статусы задач
- `[OPEN]` — Задача локализована и ожидает пакетного исправления.
- `[FIXED]` — Исправление внесено в код и проверено через `npm run build` (ожидает деплоя в Permaweb).
- `[DEPLOYED]` — Опубликовано в Arweave Permaweb.

---

## Список задач

### [BUG-001] Мелькание фото-заглушки с рыжим сеттером в арочной рамке перед загрузкой реального фото из Arweave — [DEPLOYED]

- **ID:** `BUG-001`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — добавлены состояния загрузки метаданных/изображения и тёплый скелетон-плейсхолдер вместо преждевременного рендера `FALLBACK_PORTRAIT`/`PLACEHOLDER` в `MemorialPage.jsx` и `MemorialCard.jsx`, убран ошибочный фоллбэк на JSON `txId` в `MemorialCard.jsx`)
- **Приоритет:** `High` (UX / Visual Polish)
- **Маршрут / Область:** `/#/memorial/:id` (например, `/#/memorial/1`)
- **Затронутые файлы и строки:**
  - `frontend/src/components/MemorialPage.jsx`:
    - Строка `25`: константа `FALLBACK_PORTRAIT = 'https://images.unsplash.com/photo-1544568100-847a948585b9?auto=format&fit=crop&w=800&q=80'` (фото рыжего сеттера с Unsplash).
    - Строка `144`: стейт `const [metadata, setMetadata] = useState(null);` (инициализируется `null`, не имеет флага загрузки метаданных и не сбрасывается при смене `id`).
    - Строки `159–163`: чтение ончейн-структуры `memorials(tokenId)` через `useReadContract`, где `isLoading` отслеживает **только** RPC-запрос к смарт-контракту.
    - Строки `383–391`: `useEffect`, который асинхронно запрашивает JSON-метаданные из Arweave (`fetch(getArweaveUrl(txId))`) уже после получения `parsedMemorial?.arweaveUri`.
    - Строки `393–406`: скелетон страницы `if (isLoading)` проверяет только `isLoading` от `useReadContract`, завершаясь до того, как загрузится JSON метаданных из Arweave.
    - Строки `426–430`: вычисление `rawImage = metadata?.image || ''` и `imageUrl`.
    - Строки `586–592`: рендер тега `<img>` внутри арочной рамки с атрибутом `src={imageUrl || FALLBACK_PORTRAIT}` и `onError={(e) => { e.currentTarget.src = FALLBACK_PORTRAIT; }}`.
  - *(Связанное место в галерее для справки)* `frontend/src/components/MemorialCard.jsx`:
    - Строки `12`, `58`, `343–344`, `385–391`: аналогичная константа `PLACEHOLDER` с тем же фото сеттера; пока `metadata === null`, в `imageUrl` на строке `344` подставляется `getArweaveUrl(txId)` (URL JSON-файла метаданных вместо картинки), из-за чего `<img>` выбрасывает `onError` и также может кратковременно показать сеттера до загрузки JSON.

#### Симптом (Symptom)
При открытии страницы мемориала (`/#/memorial/1`) в арочной рамке на секунду мелькает фото-заглушка с рыжим сеттером до того, как подгрузится реальная фотография питомца из Arweave.

#### Техническая причина (Root Cause)
Загрузка портрета питомца на странице `MemorialPage.jsx` происходит в три асинхронных этапа:
1. **Этап 1 (RPC контракта):** хук `useReadContract` (строки `159–161`) читает запись `memorials(tokenId)` из блокчейна (или мгновенно возвращает её из кэша `wagmi` при переходе из галереи). Как только ответ получен, `isLoading` становится `false`, скелетон страницы (строки `393–406`) скрывается, и монтируется основной интерфейс мемориала.
2. **Этап 2 (Fetch JSON-метаданных из Arweave):** на момент первого рендера после получения `parsedMemorial` стейт `metadata` (строка `144`) всё ещё равен `null`, так как `useEffect` (строки `384–391`) только запускает `fetch(getArweaveUrl(parsedMemorial.arweaveUri))`. Из-за этого на строках `427–430` переменные `rawImage` и `imageUrl` равны пустой строке `''`.
3. **Этап 3 (Рендер `<img>` и загрузка самой картинки):** на строке `590` выражение `src={imageUrl || FALLBACK_PORTRAIT}` при пустом `imageUrl` **немедленно** подставляет `FALLBACK_PORTRAIT` (URL рыжего сеттера с Unsplash). Даже когда через 100–400 мс приходит JSON метаданных и `imageUrl` меняется на `https://turbo-gateway.com/<imageTxId>`, браузер продолжает отображать уже отрисованного в этом же DOM-элементе `<img>` сеттера до тех пор, пока по сети полностью не скачается и не декодируется реальный JPEG питомца из Arweave. Кроме того, при переходе между мемориалами (`/#/memorial/1` -> `/#/memorial/2`) стейт `metadata` не сбрасывается.

#### План исправления (Fix Proposal)
1. **В `frontend/src/components/MemorialPage.jsx`:**
   - Добавить явные состояния жизненного цикла загрузки метаданных и изображения рядом со строкой `144`:
     - `const [isMetaLoading, setIsMetaLoading] = useState(true);`
     - `const [isImageLoaded, setIsImageLoaded] = useState(false);`
     - `const [hasImageError, setHasImageError] = useState(false);`
   - Обновить `useEffect` загрузки метаданных (строки `384–391`):
     - При смене `id` или `parsedMemorial?.arweaveUri` сбрасывать `setMetadata(null)`, `setIsImageLoaded(false)`, `setHasImageError(false)`.
     - Если `parsedMemorial?.arweaveUri` существует, выставлять `setIsMetaLoading(true)` перед `fetch(...)` и переводить `setIsMetaLoading(false)` в блоке `.finally()` (с защитой флагом `cancelled` от гонки запросов при быстрой навигации). Если `parsedMemorial` загружен, но `arweaveUri` пуст — сразу ставить `setIsMetaLoading(false)`.
   - Обновить рендер портрета в арочной рамке (строки `586–598`):
     - Определить итоговый источник картинки: использовать `FALLBACK_PORTRAIT` **только** тогда, когда загрузка метаданных завершена (`!isMetaLoading`), но `imageUrl` отсутствует или произошла ошибка загрузки самого изображения (`hasImageError`).
     - Пока `isMetaLoading === true` или пока реальный `imageUrl` ещё скачивается браузером (`!isImageLoaded && !hasImageError`), рендерить внутри арки тёплый скелетон-плейсхолдер (`<div className=" inset-0 bg-[#efeeeb] animate-pulse" />`) в тон палитре страницы.
     - Рендерить `<img>` только когда известен целевой URL (`imageUrl` либо финальный фоллбэк после завершения `isMetaLoading`), добавив обработчики `onLoad={() => setIsImageLoaded(true)}` и `onError={() => setHasImageError(true)}` и плавное появление через классы `transition-opacity duration-300 ${isImageLoaded || hasImageError ? 'opacity-100' : 'opacity-0'}`.
2. **(Опционально заодно) В `frontend/src/components/MemorialCard.jsx`:**
   - На строке `344` убрать ошибочный фоллбэк `(txId ? getArweaveUrl(txId) : '')` для `imageUrl` (так как `txId` — это ID JSON-метаданных, а не изображения) и использовать уже существующий стейт `isMetaLoading` (строка `58`), чтобы до загрузки метаданных показывать нейтральный скелетон вместо вызова `onError -> PLACEHOLDER`.
3. **Проверка ограничений Permaweb-билда:**
   - **Лимит чанков (`<= 90 KB`):** решение использует исключительно стандартные React-хуки (`useState`, `useEffect`) и существующие классы Tailwind CSS. Прирост размера бандла составит менее `0.4 KB` (без новых npm-пакетов или инлайн-ассетов), что гарантированно сохранит все чанки в пределах `MAX_PERMAWEB_FREE_BYTES = 90_000` (`frontend/vite.config.js`) и `<= 95_000` байт (`deploy-permaweb.mjs`).
   - **Совместимость с HyperBEAM Blob-загрузчиком:** не используются динамические пути к локальным ассетам или `import.meta.url` — работа с `getArweaveUrl` остаётся полностью совместимой с Blob-модулями HyperBEAM.

---

### [BUG-002] Слияние текста и иконки с коричневым фоном при наведении на пункт `+ Fund Wallet` (и соседние пункты) в десктопном меню кошелька — [DEPLOYED]

- **ID:** `BUG-002`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — добавлены `hover:text-on-primary transition-colors` для `+ Fund Wallet` и `hover:text-on-primary transition-colors cursor-pointer` для `Receive Funds`, `Fund Memorial`, `Export Key` в `Header.jsx`)
- **Приоритет:** `Medium` (UI / Accessibility / Contrast)
- **Маршрут / Область:** Глобальная шапка (`Header`), десктопное выпадающее меню подключённого кошелька (`userMenuOpen`)
- **Затронутые файлы и строки:**
  - `frontend/src/components/Header.jsx`:
    - Строки `300–308`: кнопка `+ Fund Wallet` с классами `className="text-left px-3 py-2 text-sm font-semibold text-primary hover:bg-surface-tint rounded-lg flex items-center gap-2 cursor-pointer"`.
    - Строки `309–321`: соседние кнопки меню встроенного кошелька Privy (`Receive Funds` на строке `311`, `Fund Memorial` на строке `314`, `Export Key` на строке `317`), использующие `text-on-surface hover:bg-surface-tint` без инверсии текста при наведении.
  - `frontend/src/index.css`:
    - Строка `11`: `--color-surface-tint: #8a4f36;`
    - Строка `26`: `--color-primary: #8a4f36;`
    - Строка `54`: `--color-on-primary: #ffffff;`

#### Симптом (Symptom)
В десктопной версии при открытии выпадающего меню адреса подключённого кошелька верхний пункт `+ Fund Wallet` имеет коричневый цвет текста и иконки. При наведении курсора (или выборе) весь прямоугольник пункта меню заливается тем же коричневым цветом, из-за чего иконка и надпись `+ Fund Wallet` полностью исчезают.

#### Техническая причина (Root Cause)
В теме Tailwind (`frontend/src/index.css`, строки `11` и `26`) CSS-переменные `--color-primary` и `--color-surface-tint` имеют **абсолютно одинаковый HEX-код `#8a4f36`** (тёмно-терракотовый / коричневый).
В `frontend/src/components/Header.jsx` на строке `305` кнопке `+ Fund Wallet` одновременно заданы классы `text-primary` (`color: #8a4f36`) и `hover:bg-surface-tint` (`background-color: #8a4f36` при `:hover`), но **отсутствует** класс `hover:text-on-primary` (или `hover:text-white`), который используется, например, на кнопке самого адреса кошелька на строке `289` (`hover:bg-surface-tint hover:text-on-primary`).
В результате при наведении курсора цвет текста (`#8a4f36`) и цвет фона (`#8a4f36`) совпадают на 100% (контраст `1:1`), и содержимое кнопки становится невидимым. Аналогично в строках `311`, `314`, `317` для пунктов `Receive Funds`, `Fund Memorial`, `Export Key` задан тёмный текст `text-on-surface` (`#1b1c1a`) поверх тёмно-коричневого `hover:bg-surface-tint` (`#8a4f36`) без `hover:text-on-primary`, что также даёт плохой контраст при наведении.

#### План исправления (Fix Proposal)
1. **В `frontend/src/components/Header.jsx` (строки `300–321`):**
   - Для кнопки `+ Fund Wallet` (строка `305`) добавить `hover:text-on-primary transition-colors` (либо использовать мягкий светло-бежевый ховер `hover:bg-secondary-container/70`, сохраняющий фирменный коричневый текст `text-primary`, или `hover:bg-surface-tint hover:text-on-primary transition-colors`, чтобы при заливке коричневым фоном `#8a4f36` текст и иконка `add_card` становились чисто белыми `#ffffff`).
   - Для остальных пунктов этого же выпадающего меню (`Receive Funds` на строке `311`, `Fund Memorial` на строке `314`, `Export Key` на строке `317`) также добавить `hover:text-on-primary transition-colors cursor-pointer` (или единый мягкий ховер `hover:bg-secondary-container/60`), чтобы все пункты меню кошелька вели себя единообразно и сохраняли высокий контраст текста и иконок при наведении.
2. **Проверка ограничений Permaweb-билда:**
   - **Лимит чанков (`<= 90 KB`):** добавление утилитарных классов `hover:text-on-primary transition-colors` (уже присутствующих в CSS-бандле проекта, т.к. они используются на строке `289` того же файла) увеличит размер JS-чанка менее чем на `100 байт`, не влияя на лимит `<= 90 KB`.
   - **Совместимость с HyperBEAM Blob-загрузчиком:** правка затрагивает только строковые `className` внутри React-компонента `Header.jsx` и полностью совместима с HyperBEAM.

---

### [BUG-003] Лишняя точка в конце главного заголовка `Eternal memory for your beloved friend.` на главной странице — [DEPLOYED]

- **ID:** `BUG-003`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — удалена завершающая точка из `<h1>` в `Gallery.jsx`)
- **Приоритет:** `Low` (Typography / Copywriting)
- **Маршрут / Область:** `/#/` (Главная страница, Hero-секция в `Gallery`)
- **Затронутые файлы и строки:**
  - `frontend/src/components/Gallery.jsx`:
    - Строки `212–214`: заголовок первого уровня `<h1>`, внутри которого на строке `213` захардкожен текст `Eternal memory for your beloved friend.` с точкой на конце.

#### Симптом (Symptom)
На главной странице сайта в Hero-блоке отображается заголовок `Eternal memory for your beloved friend.` с символом точки `.` в конце. По правилам типографики в заголовках точка в конце не ставится.

#### Техническая причина (Root Cause)
В компоненте `frontend/src/components/Gallery.jsx` (строки `212–214`) внутри тега `<h1 className="font-display-lg-mobile md:font-display-lg ...">` на строке `213` строковый литерал заголовка записан с завершающей точкой: `Eternal memory for your beloved friend.` (в отличие от остальных заголовков на странице, например `<h2 ...>A Permanent Sanctuary</h2>` на строке `233`, где точка отсутствует).

#### План исправления (Fix Proposal)
1. **В `frontend/src/components/Gallery.jsx` (строки `212–214`):**
   - На строке `213` удалить завершающий символ `.` из текста внутри `<h1>`, заменив:
     `Eternal memory for your beloved friend.`
     на:
     `Eternal memory for your beloved friend`
2. **Проверка ограничений Permaweb-билда:**
   - **Лимит чанков (`<= 90 KB`):** удаление 1 байта из строкового литерала уменьшит размер скомпилированного чанка и гарантированно не нарушит лимит `MAX_PERMAWEB_FREE_BYTES = 90_000` (`<= 95_000` байт в `deploy-permaweb.mjs`).
   - **Совместимость с HyperBEAM Blob-загрузчиком:** изменение затрагивает только статический текст в JSX-разметке и полностью совместимо с HyperBEAM Blob-загрузчиком.

---

### [BUG-004] Нарушенная визуальная иерархия карточки мемориала (My Memorials / MemorialCard) для мобильных и возрастных пользователей (55+) и перекрывающий бейдж поверх фото — [DEPLOYED]

- **ID:** `BUG-004`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — удалён бейдж `Private/Unlisted` поверх фото в `MemorialCard.jsx`, переключатель приватности перенесён в компактный чип в шапке вне `<Link>`, блок свечи выделен контрастной кнопкой `Light a Candle` / `Keep the Flame Alive` с `LightCandleModal` и оптимистичным обновлением, повышены кегль и контраст в `CandleAltar.jsx`, обновлён `SkeletonCard` и передан `refetchCandles` в `MyMemorials.jsx`)
- **Приоритет:** `High` (UX / Accessibility / Mobile Visual Hierarchy)
- **Маршрут / Область:** `/#/my` (раздел My Memorials) и `/#/` (компонент `MemorialCard`, переиспользуемый также в `Gallery`)
- **Затронутые файлы и строки:**
  - `frontend/src/components/MemorialCard.jsx`:
    - Строки `382–473`: единый тег `<Link to={`/memorial/${tokenId}`}>` оборачивает всю верхнюю и среднюю часть карточки (фото, заголовок с датами и блок свечи `CandleAltar`).
    - Строки `408–419`: абсолютный тёмный бейдж `Private/Unlisted` (`bg-black/60 backdrop-blur-md text-white/95`, иконка `lock`) поверх правого верхнего угла фотографии питомца при `isPublic === false` *(дополнительно: на строках `393–406` поверх левого верхнего угла фото также рендерятся статусные бейджи модерации `Banned by Admin` / `Under Review`)*.
    - Строки `424–448`: строка заголовка карточки (`flex justify-between items-start mb-4`), где имя питомца (`petName`), годы жизни и теги вида/породы занимают левую часть, а правая часть сейчас пустует.
    - Строки `450–471`: блок свечи (`CandleAltar` в обёртке `min-h-[78px] rounded-2xl`), который выглядит как пассивный инфо-бокс без кнопки призыва к действию (`title="The flame has rested · Click to rekindle"` на строке `466` работает только по наведению мыши на десктопе).
    - Строки `475–536`: подвал карточки с кнопкой владельца `Public (Click to Hide)` / `Hidden from Gallery (Click to Publish)` (`w-full min-h-[44px] py-2.5 px-3 rounded-xl`, строки `488–532`), выполненной как единственная крупная полноширинная кнопка внизу карточки.
  - `frontend/src/components/CandleAltar.jsx`:
    - Строки `18–118`: отображает только декоративные иконки пламени/погасшей свечи и мелкий приглушённый текст (`11px` `text-[#7A6B60]` на строке `67` или `11.5px` italic `text-[#7D6E62]` `"The flame has rested"` + `10.5px` `text-[#9A8B7E]` на строках `110–115`) без кнопки действия.
  - `frontend/src/components/MyMemorials.jsx`:
    - Строки `78–94`, `206–229`: `MyMemorialItem` читает `candle_expires_at` и `total_candles_lit` через `useReadContract` (без сохранения `refetch`) и передаёт в `MemorialCard` пропы `isOwner={true}`, `isTogglingVisibility`, `onToggleVisibility`, `candleExpiresAt`, `totalCandlesLit`, `onUpdate={onRefetch}`.
    - Строки `28–48`: `SkeletonCard` имитирует старую раскладку с крупным элементом в подвале.
  - *(Эталон стиля кнопки и смежное использование)*:
    - `frontend/src/components/MemorialPage.jsx` (строки `647–695`): блок `Unified Compact Tribute Box`, где внутри единого тёплого контейнера под статусом свечей расположена акцентная терракотовая кнопка `Light a Candle` / `Keep the Flame Alive` (строки `687–693`).
    - `frontend/src/components/Gallery.jsx` (строки `399–419`): рендерит `<MemorialCard>` в публичной галерее (где `isOwner` не передаётся, а скрытые мемориалы отфильтровываются).

#### Симптом (Symptom)
1. На скрытых мемориалах в разделе `My Memorials` поверх фотографии питомца отображается тёмная плашка `PRIVATE/UNLISTED`, визуально перекрывающая портрет.
2. В блоке свечи (`The flame has rested` или горящая свеча) нет явной кнопки действия — для возрастных пользователей (55+) и людей со слабым зрением на смартфоне неочевидно, что сюда можно и нужно нажимать для зажжения свечи.
3. Переключатель приватности `Public (Click to Hide)` / `Hidden from Gallery (Click to Publish)` оформлен как главная массивная кнопка во всю ширину в подвале карточки, из-за чего пользователи 55+ на мобильных устройствах по ошибке нажимают именно на него (запуская транзакцию смены приватности) вместо зажжения свечи.

#### Техническая причина (Root Cause)
1. **Перекрытие фотографии (`MemorialCard.jsx:L408-419`):** статус приватности `isPublic === false` выведен абсолютным оверлеем `absolute top-3 right-3` прямо внутри контейнера фотографии (`relative h-64`, `L384`), а не рядом с заголовком карточки.
2. **Инвертированная визуальная иерархия (`MemorialCard.jsx:L450-536`, `CandleAltar.jsx:L66-117`):**
   - Блок свечи внутри `<Link>` (`L450–471`) не содержит ни элемента `<button>`, ни контрастного призыва к действию, а текст в `CandleAltar` имеет мелкий кегль (`10.5px–11.5px`) и низкий контраст (`#7D6E62` / `#9A8B7E` на кремовом фоне). Подсказка `"Click to rekindle"` спрятана в HTML-атрибуте `title` (`L466`), который не отображается на сенсорных экранах смартфонов.
   - Напротив, второстепенное административное действие — переключение видимости в галерее (`L488–532`) — рендерится **единственной** кнопкой в карточке, растянутой на всю ширину (`w-full min-h-[44px]`) в нижней зоне большого пальца на смартфоне. По закону визуальной иерархии именно она воспринимается пользователем как основной CTA карточки.
3. **Монолитный `<Link>` (`L382–473`):** обёртка ссылкой вокруг заголовка и блока свечи не позволяет разместить компактный чип приватности справа от имени питомца (`L424`) и отдельную кнопку зажжения свечи внутри блока свечи без невалидной вложенности `<button>` внутрь `<a>`.

#### План исправления (Fix Proposal)
1. **В `frontend/src/components/MemorialCard.jsx` очистить фотографию от бейджа `PRIVATE/UNLISTED` (`L408–419`):**
   - Полностью удалить блок `Top-Right Unlisted Badge` (`{isPublic === false && (...)}`), чтобы фотография питомца всегда оставалась чистой без перекрывающих плашек *(при желании сохранить полную чистоту портрета для всех состояний — также перенести бейджи модерации `Banned by Admin` / `Under Review` со строк `393–406` из-под фото в текстовую часть карточки)*.
2. **Перестроить структуру `<Link>` и перенести переключатель приватности в спокойный компактный чип в строке заголовка (`L382–448`, `L475–536`):**
   - Ограничить `<Link to={`/memorial/${tokenId}`}>` только фотографией (`L384–420`) и левым текстовым блоком шапки (имя питомца `petName`, даты `displayDate`, чипы `cleanSpecies`/`breed` — `L425–447`), чтобы ни одна `<button>` не была вложена внутрь `<a>`.
   - Удалить массивную полноширинную кнопку из подвала карточки (`L475–536`).
   - В правую часть строки с именем питомца (`<div className="flex justify-between items-start gap-2.5 mb-4">` на строке `424`, вне `<Link>`) перенести компактный второстепенный чип приватности при `isOwner && onToggleVisibility`:
     - Использовать спокойный контурный/приглушённый стиль без тяжёлой заливки (`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] rounded-full text-[11px] font-medium border transition-colors touch-manipulation`):
       - Для `isPublic === true`: спокойный чип `border-outline-variant/50 bg-transparent text-on-surface-variant hover:bg-surface-container` с иконкой глобуса и коротким текстом `Public` (`aria-label="Public in gallery — tap to hide"`, `title="Public — Click to Hide"`).
       - Для `isPublic === false`: мягкий чип `bg-stone-100 text-stone-700 border-stone-300/80 hover:bg-stone-200/70` с иконкой замка и коротким текстом `Private` (или `Hidden`, `aria-label="Hidden from gallery — tap to publish"`, `title="Hidden from Gallery — Click to Publish"`), одновременно заменяющий удалённый бейдж с фотографии.
       - Для `isTogglingVisibility`: спиннер и `Updating...`.
       - Для `isBannedEffective`: компактная некликабельная метка `Locked` / `Banned` вместо крупного баннера в подвале.
3. **Сделать блок свечи главным акцентом карточки с контрастной терракотовой CTA-кнопкой (`MemorialCard.jsx:L450-471`, `CandleAltar.jsx:L66-117`, `MyMemorials.jsx:L78-94`):**
   - Вынести блок свечи (`L450–471`) из-под `<Link>` и оформить его по аналогии с `Unified Compact Tribute Box` в `MemorialPage.jsx` (`L647–695`): тёплый контейнер (`rounded-2xl p-3.5 border`), внутри которого сверху отображается `<CandleAltar />`, а снизу — явная и контрастная кнопка действия:
     - При `!isBannedEffective`: полноширинная кнопка `w-full min-h-[44px] mt-2.5 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#b56b4d] to-[#8a4f36] hover:from-[#a45c3f] hover:to-[#723f2b] text-white font-bold text-xs sm:text-[13px] uppercase tracking-wider shadow-[0_4px_14px_rgba(138,79,54,0.28)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer touch-manipulation` с иконкой пламени и текстом `{isBurning ? 'Keep the Flame Alive' : 'Light a Candle'}`. *(Оттенок усилен от `#D48C6F`/`#c07a5d` со страницы мемориала к фирменному `#8a4f36` `--color-primary`, чтобы белый текст уверенно проходил порог контраста WCAG AA `>= 4.5:1` для пользователей 55+ со слабым зрением.)*
     - По клику на кнопку открывать `<LightCandleModal>` напрямую из `MemorialCard` (по аналогии с `ReportModal` на `L579–586`, с локальным оптимистичным стейтом `localOptimisticExpiry` / `localExtraCandles`, как в `MemorialPage.jsx:L345-367`, и обновлением данных через `onUpdate` + `refetch` контракта), чтобы пожилому пользователю не приходилось делать лишний переход на отдельную страницу *(либо в `MyMemorialItem` на `MyMemorials.jsx:L78-94` дополнительно прокидывать `refetch` хуков `candle_expires_at` / `total_candles_lit`, т.к. `useMemorials().refetch()` в `utils/useMemorials.js` эти поля не читает)*.
   - В `frontend/src/components/CandleAltar.jsx` (`L66–117`) повысить читаемость статуса для 55+: увеличить размер шрифта с `10.5px–11.5px` до `12px–13px` и усилить контраст цвета текста (`#4A4038` / `#5A5047` вместо бледного `#9A8B7E`).
   - В `frontend/src/components/MyMemorials.jsx` (`L28–48`) синхронизировать `SkeletonCard` с обновлённой геометрией карточки (компактный чип в шапке + кнопка в блоке свечи).
4. **Проверка ограничений Permaweb-билда:**
   - **Лимит чанков (`<= 90 KB`):** используются только стандартные React-хуки, Tailwind-классы и уже присутствующий в бандле компонент `LightCandleModal` (уже импортируется в `MemorialPage.jsx` в том же роутере `App.jsx`), без новых npm-зависимостей и инлайн-ассетов. Плагин `arweavePermawebChunkLimitPlugin` в `frontend/vite.config.js` гарантирует размер каждого чанка `<= MAX_PERMAWEB_FREE_BYTES (90_000)` (`<= 95_000` байт в `deploy-permaweb.mjs`).
   - **Совместимость с HyperBEAM Blob-загрузчиком:** правки затрагивают только JSX-разметку, CSS-классы и React-состояние без относительных путей к локальным файлам или зависимостей от `document.baseURI`.

---

### [BUG-005] Предупреждение WalletConnect Verify API (`Security Alert: This domain cannot be verified` / `Malicious domain`) при подключении Tangem на `https://memorychain.ar.io` — [DEPLOYED]

- **ID:** `BUG-005`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — прописан `VITE_WALLETCONNECT_PROJECT_ID=96ccb08c5be90c8a525d03c5c2723a8a` в `.env` и `.env.production`, экспортирован `WALLETCONNECT_PROJECT_ID` и обновлены `WALLETCONNECT_METADATA` в `chains.js`, передан `walletConnectCloudProjectId` в `PrivyProvider` и удалены неподдерживаемые `metadata` в `main.jsx`, создан `public/.well-known/walletconnect.json`, добавлена поддержка `.well-known/*` и симлинков в `deploy-permaweb.mjs`)
- **Приоритет:** `High` (Security / Wallet Connection Trust / Web3 UX)
- **Маршрут / Область:** Глобальная инициализация Privy / Wagmi / WalletConnect (`https://memorychain.ar.io`) и пайплайн Permaweb-сборки/деплоя
- **Затронутые файлы и строки:**
  - `frontend/src/main.jsx`:
    - Строка `10`: импорт `WALLETCONNECT_METADATA` и `wagmiConfig` из `./config/chains`.
    - Строки `19–58`: компонент `<PrivyProvider appId="cmriav2u300wd0cjnf2wy07xb" config={{ ... }}>` — в объекте `config` (строки `21–57`) **отсутствует** `walletConnectCloudProjectId`.
    - Строки `46–52`: попытка передать `WALLETCONNECT_METADATA` через `externalWallets.walletConnect.metadata` (строка `49`) и `config.metadata` (строка `52`).
    - Строка `60`: `<WagmiProvider config={wagmiConfig}>`.
  - `frontend/src/config/chains.js`:
    - Строка `5`: `import { createConfig } from '@privy-io/wagmi';`
    - Строки `39–44`: константа `WALLETCONNECT_METADATA` (`url: typeof window !== 'undefined' ? window.location.origin : 'https://arweave.net'`, `icons: []`).
    - Строки `48–54`: `wagmiConfig = createConfig({ chains: ..., transports: ... })` (без массива `connectors`; обёртка `@privy-io/wagmi` в `createConfig.mjs:L1` всё равно отфильтровывает все коннекторы кроме `mock`).
  - `frontend/.env` (строки `1–4`) и `frontend/.env.production` (строки `1–4`):
    - Отсутствует переменная окружения для собственного Reown / WalletConnect Cloud Project ID (например, `VITE_WALLETCONNECT_PROJECT_ID`).
  - `frontend/public/`:
    - Содержит только `favicon.svg` и `icons.svg`; директория `.well-known/` (`walletconnect.json`) отсутствует.
  - `frontend/scripts/deploy-permaweb.mjs`:
    - Строки `34–56`: таблица `MIME_BY_EXT` и `getMimeType` (`.json` -> `'application/json; charset=utf-8'`, `.txt` -> `'text/plain; charset=utf-8'`, но для файлов без расширения возвращается `'application/octet-stream'`).
    - Строки `58–71`: `walkFiles` (через `fs.readdirSync(dir, { withFileTypes: true })`).
    - Строки `141–244`: префлайт-проверка (`<= 95_000` байт), загрузка DataItem и сборка Arweave Path Manifest v0.2.0 (`manifestObject.paths`).
  - *(Поведение используемых SDK, проверенное в `frontend/node_modules`)*:
    - `@privy-io/react-auth@3.35.1` (`dist/dts/types-DuL6fcsz.d.ts:L1484-1495, L1709`, `dist/esm/context-ByTn6ZrD.mjs`, `dist/esm/toViemAccount-Z2gAjYz1.mjs`):
      - Поддерживает в `PrivyClientConfig` параметр `walletConnectCloudProjectId` (`L1709`); при его отсутствии и отсутствии настройки на сервере Privy использует встроенный дефолтный ID Privy `"34357d3c125c2bcf2ce2bc3309d98715"`.
      - Тип `ExternalWalletsConfig.walletConnect` (`L1484–1495`) принимает только `{ enabled: boolean }`; `externalWallets.walletConnect.metadata` и `config.metadata` парсером `generateAppConfig` отбрасываются.
      - Класс `Bt.createProvider()` инициализирует `EthereumProvider.init(...)` с `projectId: this.walletConnectCloudProjectId` и жёстко сформированным `metadata: { description: this.privyAppName, name: this.privyAppName, url: window.location.origin, icons: [] }`.
    - `@walletconnect/core` (`dist/index.js`, класс `Verify`): отправляет аттестацию на `${verifyUrlV3}/attestation?projectId=${this.core.projectId}&origin=${window.location.origin}&id=...`.

#### Симптом (Symptom)
При подключении мобильного кошелька (в частности Tangem) через WalletConnect к сайту `https://memorychain.ar.io` кошелёк показывает критическое предупреждение безопасности WalletConnect Verify API: `Security Alert: This domain cannot be verified` / `Malicious domain` / `Known security risk`.

#### Техническая причина (Root Cause)
1. **Инициация WalletConnect без собственного `projectId` и верифицированного домена в Reown Cloud:**
   - Wagmi (`frontend/src/config/chains.js:L48-54`) работает через `@privy-io/wagmi`, поэтому соединение WalletConnect создаётся исключительно внутри `@privy-io/react-auth` (`PrivyProvider`).
   - В `frontend/src/main.jsx:L21-57` **не передан** `walletConnectCloudProjectId` (и отсутствует соответствующая env-переменная в `.env` / `.env.production`). Если `wallet_connect_cloud_project_id` также не задан в Privy Dashboard для `appId="cmriav2u300wd0cjnf2wy07xb"`, Privy SDK использует свой дефолтный `projectId` (`"34357d3c125c2bcf2ce2bc3309d98715"`), привязанный к инфраструктуре Privy, а не к `https://memorychain.ar.io`.
   - WalletConnect Verify API проверяет связку `projectId` + `origin` (`window.location.origin` = `https://memorychain.ar.io`). Поскольку `https://memorychain.ar.io` не авторизован и не верифицирован под этим `projectId` в Reown Cloud (и на поддомене ArNS `ar.io` нельзя добавить обычную DNS `TXT`-запись на корневой домен), сервер аттестации возвращает статус непроверенного/несовпадающего домена, что в Tangem отображается как `This domain cannot be verified` / `Security Alert`.
2. **Мёртвая конфигурация `WALLETCONNECT_METADATA` и пустые `icons: []`:**
   - На `https://memorychain.ar.io` выражение `window.location.origin` (и в `WALLETCONNECT_METADATA.url` на `chains.js:L42`, и в самом Privy `Bt.createProvider()`) действительно даёт `'https://memorychain.ar.io'`.
   - Однако передача `metadata: WALLETCONNECT_METADATA` в `frontend/src/main.jsx:L49, L52` **не работает**: в `@privy-io/react-auth@3.35.1` таких опций в `PrivyClientConfig` нет, и SDK их молча игнорирует. Вместо этого Privy всегда подставляет `name: privyAppName`, `description: privyAppName`, `url: window.location.origin` и **`icons: []`** (пустой массив; аналогично и в `chains.js:L43` указано `icons: []`, а в `index.html:L7` используется `data:image/svg+xml`).
3. **Готовность пайплайна сборки и `deploy-permaweb.mjs` для `.well-known/walletconnect.json`:**
   - В текущем репозитории в `frontend/public/` нет директории `.well-known/` и файла `walletconnect.json`.
   - Проверка `vite` (`copyDir` в `node_modules/vite/dist/node/chunks/node.js:L2151-2160`) и `frontend/scripts/deploy-permaweb.mjs` (`walkFiles` на строках `58–71`, `MIME_BY_EXT` на строках `39, 50`) показала: **ни `vite build`, ни `deploy-permaweb.mjs` НЕ отфильтровывают скрытые папки и файлы, начинающиеся с `.`!** При наличии `frontend/public/.well-known/walletconnect.json` скрипт включит путь `".well-known/walletconnect.json"` в `manifestObject.paths` с `Content-Type: application/json; charset=utf-8`.
   - Единственные пробелы в `deploy-permaweb.mjs` для `.well-known/*`: `entry.isFile()` (`L65`) не обрабатывает символические ссылки, для файлов без расширения внутри `.well-known/` возвращается `application/octet-stream` (`L55`), и нет явного pre-flight лога/валидации наличия файлов верификации в манифесте.

#### План исправления (Fix Proposal)
1. **Подключить собственный Reown (WalletConnect) Project ID (`96ccb08c5be90c8a525d03c5c2723a8a`) в `frontend/.env`, `frontend/.env.production`, `frontend/src/config/chains.js` и `frontend/src/main.jsx`:**
   - **Контекст Reown Cloud (уже выполнено в панели управления):** проект с ID `96ccb08c5be90c8a525d03c5c2723a8a` создан, а домен `https://memorychain.ar.io` уже добавлен в **Domain Allowlist** в панели Reown (статус `Allowlisted now`).
   - **Обязательно при выполнении `/fix-backlog`:** добавить в `frontend/.env` и `frontend/.env.production` строку:
     `VITE_WALLETCONNECT_PROJECT_ID=96ccb08c5be90c8a525d03c5c2723a8a`
     *(и продублировать этот же `Project ID` `96ccb08c5be90c8a525d03c5c2723a8a` в настройках приложения `cmriav2u300wd0cjnf2wy07xb` в Privy Dashboard)*.
   - В `frontend/src/config/chains.js` (`L38–44`):
     - Экспортировать `WALLETCONNECT_PROJECT_ID = String(env.VITE_WALLETCONNECT_PROJECT_ID || '96ccb08c5be90c8a525d03c5c2723a8a').trim()`.
     - Обновить `WALLETCONNECT_METADATA`:
       - Заменить SSR-фоллбэк `'https://arweave.net'` на `'https://memorychain.ar.io'` (`url: typeof window !== 'undefined' ? window.location.origin : 'https://memorychain.ar.io'`).
       - Заполнить `icons` реальным HTTPS-URL иконки из `public/` (например, `typeof window !== 'undefined' ? [`${window.location.origin}/favicon.svg`] : ['https://memorychain.ar.io/favicon.svg']`, а лучше также добавить `apple-touch-icon` / PNG-логотип `192x192` в `public/` для совместимости со всеми мобильными кошельками).
   - В `frontend/src/main.jsx` (`L10–57`):
     - Импортировать `WALLETCONNECT_PROJECT_ID` из `./config/chains`.
     - Передать поддерживаемое Privy SDK свойство на верхний уровень `config` в `<PrivyProvider>` (используя `VITE_WALLETCONNECT_PROJECT_ID` из `.env` / `.env.production`):
       `walletConnectCloudProjectId: WALLETCONNECT_PROJECT_ID,`
     - Удалить неиспользуемые/неподдерживаемые Privy v3 поля `externalWallets.walletConnect.metadata` (`L49`) и `config.metadata` (`L52`), оставив `externalWallets: { walletConnect: { enabled: true } }`.
     - В Privy Dashboard (`appId="cmriav2u300wd0cjnf2wy07xb"`) и в Reown Cloud Dashboard синхронизировать официальное имя (`Memory Chain`), описание, домен (`https://memorychain.ar.io`) и логотип — т.к. `Bt.createProvider()` в `@privy-io/react-auth@3.35.1` берёт `name`/`description` из `privyAppName` и хардкодит `icons: []`, кошельки получают логотип и верифицированный профиль dApp именно из Reown Cloud по совпавшему `projectId` и `Verify API`. *(При необходимости передавать `icons` и `description` ещё и внутри самого WalletConnect `sessionProposal` на стороне клиента в будущем — потребуется либо обновление `@privy-io/react-auth`, либо отдельный прямой коннектор WalletConnect v2 вне `@privy-io/wagmi`.)*
2. **Включить `.well-known/walletconnect.json` (и поддержку `.well-known/*`) в сборку и Arweave-манифест:**
   - Создать `frontend/public/.well-known/walletconnect.json` (с верификационным payload от Reown Cloud для `https://memorychain.ar.io`; при наличии дополнительных файлов верификации вроде `walletconnect.txt` — поместить туда же).
   - В `frontend/vite.config.js`: оставить `copyPublicDir: true` (значение по умолчанию), чтобы `vite build` копировал `public/.well-known/walletconnect.json` в `dist/.well-known/walletconnect.json`.
   - В `frontend/scripts/deploy-permaweb.mjs`:
     - В `getMimeType(filePath)` (`L53–56`): если файл находится внутри `.well-known/` и не имеет расширения (на случай `apple-app-site-association` / extensionless verification token), отдавать `'application/json; charset=utf-8'` или `'text/plain; charset=utf-8'` вместо `'application/octet-stream'` (для `.json` и `.txt` уже корректно заданы `application/json; charset=utf-8` и `text/plain; charset=utf-8`).
     - В `walkFiles` (`L58–71`): дополнительно учитывать симлинки на файлы (`entry.isFile() || (entry.isSymbolicLink() && fs.statSync(fullPath).isFile())`) и явно логировать включение скрытых `.well-known/*` файлов.
     - В `deployPermaweb` (`L172`, `L236`): вывести список включённых `.well-known/*` путей (`const wellKnownFiles = files.filter((f) => f.relPath.startsWith('.well-known/'))`) в лог деплоя и проверять их попадание в `sortedPaths` манифеста, чтобы перед обновлением ANT-записи ArNS можно было убедиться, что `https://memorychain.ar.io/.well-known/walletconnect.json` опубликован.
3. **Проверка ограничений Permaweb-билда:**
   - **Лимит чанков (`<= 90 KB`):** файл `.well-known/walletconnect.json` (< 1 KB) загружается как отдельный статический DataItem и не попадает в JS-чанки; добавление `walletConnectCloudProjectId` и обновление `WALLETCONNECT_METADATA` в `chains.js` / `main.jsx` увеличит JS-бандл менее чем на `0.2 KB`, оставаясь строго в пределах `MAX_PERMAWEB_FREE_BYTES = 90_000` (`frontend/vite.config.js`) и `<= 95_000` байт (`deploy-permaweb.mjs`).
   - **Совместимость с HyperBEAM Blob-загрузчиком:** `WALLETCONNECT_METADATA` и `walletConnectCloudProjectId` используют только `window.location.origin` (на странице `https://memorychain.ar.io` всегда равен `https://memorychain.ar.io`, независимо от Blob ES-модулей) и статические строки из `import.meta.env`; файл `.well-known/walletconnect.json` отдаётся напрямую через Arweave Path Manifest v0.2.0 (`manifestObject.paths['.well-known/walletconnect.json']`) и не затрагивает Blob-загрузчик.

---

### [BUG-006] Отсутствует контент и маршрутизация для пунктов футера ('Privacy Policy', 'Terms of Service', 'Support', 'FAQ') — [DEPLOYED]

- **ID:** BUG-006
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — выделен `Footer.jsx` с `<Link>`-маршрутами, создан `InfoPage.jsx` с точным англоязычным контентом для FAQ, Support, Privacy Policy и Terms of Service, добавлены маршруты `/privacy`, `/terms`, `/support`, `/faq` в `App.jsx`)
- **Приоритет:** Средний (UX / Информационная архитектура / 100% English UI)
- **Маршрут / Область:** Глобальный футер (`<footer>` на всех маршрутах) и маршрутизация `<HashRouter>` (`/#/faq`, `/#/support`, `/#/privacy`, `/#/terms`)
- **Затронутые файлы и строки:**
  - `frontend/src/App.jsx` (`L1-47`): `<HashRouter>` (`L13`), `<Routes>` (`L19-24` содержат только `/`, `/create`, `/memorial/:id`, `/my`) и встроенный `<footer>` (`L27-43`), где пункты `Privacy Policy`, `Terms of Service`, `Support`, `FAQ` оформлены как заглушки `<a href="#">` (`L37-40`). Отдельного файла `frontend/src/components/Footer.jsx` в репозитории сейчас нет.
  - `frontend/src/components/ScrollToTop.jsx` (`L8-16`): автоматически прокручивает окно вверх при смене `pathname` в `HashRouter`.
  - `frontend/src/hooks/useModalBehavior.js` (`L11-34`): существующий хук блокировки скролла и закрытия по `Escape` (актуален при выборе модального варианта).
  - `frontend/src/index.css`: палитра и типографика проекта (`--color-background: #fbf9f6`, `--color-surface-container-low: #f5f3f0`, `--color-primary: #8a4f36`, `--color-on-surface: #1b1c1a`, `--color-on-surface-variant: #53433e`, `--color-outline-variant: #d8c2ba`, шрифты `Libre Caslon Text` и `Plus Jakarta Sans`).
- **Симптом:**
  - Все 4 ссылки в футере сайта (`Privacy Policy`, `Terms of Service`, `Support`, `FAQ`) не содержат контента и ведут в никуда (`href="#"`). При нажатии на любую из них пользователь вместо открытия справки или юридической информации перебрасывается в корень hash-роутера `/#/` (теряя контекст страницы `/create`, `/my` или `/memorial/:id`).
  - Пожилым пользователям (55+) и владельцам мобильных кошельков недоступны встроенные инструкции по входу через Email (Privy), пополнению Base ETH, работе с QR-кодами и разъяснение предупреждений мобильных кошельков на шлюзах `.ar.io`.
- **Техническая причина:**
  - Блок `<footer>` встроен инлайн в `frontend/src/App.jsx` (`L27-43`), и ссылки (`L37-40`) заданы как `<a href="#">` без `onClick`-обработчиков или маршрутов. В `<HashRouter>` переход по `href="#"` перезаписывает `window.location.hash`, возвращая приложение на корневой маршрут `/`.
  - В `<Routes>` (`App.jsx:L19-24`) и среди компонентов (`frontend/src/components/`) отсутствуют разделы/страницы или модальное окно для отображения текстов FAQ, Support, Privacy Policy и Terms of Service. Поиск по `frontend/src` подтверждает, что больше нигде в приложении эти пункты не реализованы.
- **План исправления (Fix Proposal):**
  1. **Выделить `Footer.jsx` и добавить маршруты в `App.jsx` (100% English UI & copy):**
     - Вынести футер из `frontend/src/App.jsx` (`L27-43`) в отдельный компонент `frontend/src/components/Footer.jsx` (или обновить разметку напрямую в `App.jsx`) и заменить заглушки `<a href="#">` (`L37-40`) на ссылки `<Link>` / `<NavLink>` из `react-router-dom`:
       - `<Link to="/privacy">Privacy Policy</Link>`
       - `<Link to="/terms">Terms of Service</Link>`
       - `<Link to="/support">Support</Link>`
       - `<Link to="/faq">FAQ</Link>`
     - Создать единый лёгкий data-driven компонент страницы `frontend/src/components/InfoPage.jsx`, принимающий проп `section` (`'faq' | 'support' | 'privacy' | 'terms'`), и зарегистрировать 4 маршрута в `<Routes>` (`App.jsx:L19-24`):
       - `<Route path="/privacy" element={<InfoPage section="privacy" />} />`
       - `<Route path="/terms" element={<InfoPage section="terms" />} />`
       - `<Route path="/support" element={<InfoPage section="support" />} />`
       - `<Route path="/faq" element={<InfoPage section="faq" />} />`
     - **Почему рекомендуются отдельные страницы-маршруты (а не только модальные окна):**
       - Сохраняются постоянные прямые ссылки (`/#/faq`, `/#/support`, `/#/privacy`, `/#/terms`), которые удобно отправлять близким или открывать заново, а кнопка «Назад» в браузере корректно возвращает пользователя на мемориал или форму создания. `ScrollToTop.jsx` уже обрабатывает смену `pathname`.
       - Крупная одноколоночная страница (`max-w-3xl mx-auto px-margin-mobile md:px-margin-desktop py-12`) гораздо удобнее для чтения пользователями 55+ на смартфонах, чем прокрутка внутри узкого модального окна. *(Допустимая альтернатива — единое модальное окно `InfoModal` на базе `hooks/useModalBehavior.js`, управляемое через query/state, но маршруты предпочтительнее для доступности и деления ссылками).*
  2. **Визуальное оформление в тёплом стиле проекта и доступность (55+):**
     - Оформить `InfoPage.jsx` строго на английском языке (`100% English UI & copy`) в тёплой палитре из `frontend/src/index.css`: фон `bg-background` (`#fbf9f6`), карточки пунктов `bg-surface-container-low` (`#f5f3f0`) с рамкой `border border-outline-variant/25 rounded-2xl p-6 md:p-7`, заголовки `Libre Caslon Text` (`text-on-surface`, `#1b1c1a`), комфортный основной текст `Plus Jakarta Sans` (`text-base leading-relaxed text-on-surface-variant`, `#53433e`) и тёплые терракотовые акценты `--color-primary` (`#8a4f36`).
     - Сверху страницы разместить навигационную ссылку возврата `← Back to Gallery` (`<Link to="/">`) и переключатель-табы между четырьмя разделами (`FAQ`, `Support`, `Privacy Policy`, `Terms of Service`), чтобы пользователь мог ознакомиться со всеми разделами за один визит без повторного скролла в футер.
  3. **Точный англоязычный контент (добавить дословно без перевода и изменений):**
     - **Section 1 — FAQ (`Frequently Asked Questions`, `/#/faq`):**
       - **What is Memory Chain?**
         `Memory Chain is a decentralized sanctuary created to honor and preserve the memory of beloved pets forever on the blockchain.`
       - **How does permanent storage work?**
         `Pet portraits, stories, and metadata are permanently stored on the Arweave Permaweb, while memorial records and tribute candles are powered by smart contracts on the Base network. Once created, a memorial remains accessible forever without recurring subscriptions.`
       - **How do tribute candles work?**
         `Anyone visiting a memorial can light a virtual candle in loving memory of a pet. Each candle is recorded on the Base blockchain and keeps the memorial's flame glowing.`
       - **Can I keep a memorial private for my family?**
         `Yes. In the "My Memorials" section, you can toggle any memorial between "Public" and "Hidden from Gallery". Hidden memorials do not appear in the public gallery but remain accessible to you and your loved ones via direct link or QR code.`
       - **Why does my mobile wallet show an unverified domain warning on .ar.io?**
         `Decentralized Permaweb gateways (*.ar.io) are occasionally flagged as unfamiliar by automated mobile wallet filters. Connecting to memorychain.ar.io is completely safe. For the smoothest experience on mobile devices, we recommend signing in directly with your Email via Privy.`
         *(Примечание при вёрстке: в тексте ответа выделить `*.ar.io` и `memorychain.ar.io` аккуратным моноширинным или полужирным акцентом при желании, сохраняя точный текст).*
     - **Section 2 — Support (`Support`, `/#/support`):**
       - **Signing In (Email Recommended for Mobile & Family):**
         `The easiest way to use Memory Chain is by signing in with your Email. Powered by Privy, this automatically creates a secure, self-custodial wallet for you behind the scenes—no browser extensions, seed phrases, or external wallet apps required.`
       - **Funding Your Wallet & Lighting Candles:**
         `Creating a memorial or lighting a candle requires a tiny network fee (gas) in Base ETH. You can top up your balance using the "+ Fund Wallet" button in the header or by sending a small amount of ETH on the Base network to your wallet address.`
       - **Sharing a Memorial via QR Code:**
         `Every memorial page generates a unique QR code and permanent Permaweb link that you can share with family members, print in a photo album, or place on a physical keepsake.`
     - **Section 3 — Privacy Policy (`Privacy Policy`, `/#/privacy`):**
       - **No Centralized Data Harvesting:**
         `Memory Chain does not operate centralized databases to track, profile, or sell your personal information.`
       - **Authentication & Embedded Wallets:**
         `Email sign-in is securely processed by Privy, generating a non-custodial wallet that only you control.`
       - **Permanent Public Blockchain Records:**
         `By design, photos, pet names, dates, and tributes uploaded to the Arweave Permaweb and the Base blockchain are immutable and permanently stored across decentralized nodes. Toggling a memorial to "Hidden" removes it from our website's public gallery, while the underlying blockchain record remains permanent.`
     - **Section 4 — Terms of Service (`Terms of Service`, `/#/terms`):**
       - **Respectful Use:**
         `Memory Chain is a space of remembrance and compassion. By using this service, you agree to upload only genuine pet memorials and refrain from posting offensive, unlawful, or copyright-infringing content.`
       - **Decentralized & Irreversible Transactions:**
         `Because Memory Chain operates directly on the Base blockchain and the Arweave Permaweb, all published memorials and on-chain transactions are permanent and irreversible.`
       - **Self-Custody & Disclaimer:**
         `Users are solely responsible for maintaining access to their connected wallets or email accounts. The application is provided "as is" on the decentralized Permaweb.`
  4. **Проверка ограничений Permaweb-билда:**
     - **Лимит чанков (`<= 90 KB`):** один статический data-driven компонент `InfoPage.jsx` (и выделенный `Footer.jsx`) без сторонних библиотек добавляет ~`4–6 KB` несжатого JS; при желании можно подключить `InfoPage` через `React.lazy(() => import('./components/InfoPage'))` с `<Suspense>`, вынося текст в отдельный микро-чанк. В обоих вариантах размер каждого чанка остаётся значительно ниже порога `MAX_PERMAWEB_FREE_BYTES = 90_000` (`frontend/vite.config.js`) и лимита `< 95 KB` (`deploy-permaweb.mjs`).
     - **Совместимость с HyperBEAM Blob-загрузчиком:** `HashRouter` обрабатывает маршруты `#/faq`, `#/support`, `#/privacy`, `#/terms` полностью на стороне клиента без сетевых запросов к путям шлюза или манифеста; статический синхронный импорт `InfoPage` вообще не создаёт дополнительных динамических импортов, а при использовании `React.lazy` плагин `arweavePermawebChunkLimitPlugin` (`frontend/vite.config.js`) автоматически перепишет `import(...)` на `globalThis.__mc_dyn_import__`.

---

### [BUG-007] Цветовая дифференциация чипов приватности (`Public` / `Private`) в `MemorialCard` и модальное окно с QR-кодом сайта в `Header` — [DEPLOYED]

- **ID:** `BUG-007`
- **Статус:** `[DEPLOYED]` (`2026-11-14`, Manifest TX ID: `WRcLObZJuIiDLbGeO7GJOkgEle5cVbgsdwSPrEvCb8g` — применены пастельные цвета для чипов `Public` / `Private` / `Locked` в `MemorialCard.jsx`, создан `SiteQrModal.jsx` и добавлена кнопка `Share Memory Chain QR` в `Header.jsx`)
- **Приоритет:** `Medium` (UI / Visual Polish / Shareability)
- **Маршрут / Область:** `/#/my` (карточка `MemorialCard`) и глобальная шапка (`Header`, десктоп и мобильное меню)
- **Затронутые файлы:**
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/SiteQrModal.jsx`
  - `frontend/src/components/Header.jsx`

#### Симптом (Symptom)
1. Компактные чипы статуса `Public` и `Private` в шапке `MemorialCard` выглядели визуально слишком похоже, из-за чего требовалось вчитываться в текст бейджа.
2. В шапке сайта отсутствовал быстрый способ открыть и поделиться QR-кодом на корневой сайт `https://memorychain.ar.io` без перехода на конкретный мемориал.

#### План и выполненное исправление (Fix Applied)
1. **В `frontend/src/components/MemorialCard.jsx`:**
   - Для чипа `Public` применён мягкий пастельный шалфейно-зелёный стиль (`bg-[#eef4ef] border-[#c8dccb] text-[#3b6344] hover:bg-[#e1ede3] hover:border-[#b5d0b9]`).
   - Для чипа `Private` (интерактивного и статического) и `Locked` применён тёплый пастельный песочно-терракотовый стиль (`bg-[#f6eee8] border-[#e2cab8] text-[#8a5232]` с `hover:bg-[#ede0d6] hover:border-[#d4b59e]` для интерактивной кнопки).
2. **В `frontend/src/components/SiteQrModal.jsx` и `frontend/src/components/Header.jsx`:**
   - Создан компонент `SiteQrModal`, отображающий в тёплом стиле приложения заголовок `Share Memory Chain`, описание `Eternal sanctuary for beloved pets on the Permaweb`, `QRCodeCanvas` на `https://memorychain.ar.io` и кнопку `Copy Site Link`.
   - В `Header.jsx` рядом с `<BrandLogo />` (при сохранении перехода на `/` по клику на логотип) и в мобильном меню добавлена кнопка с иконкой QR-кода (`title="Share Memory Chain QR"`), открывающая `SiteQrModal`.
3. **Проверка ограничений Permaweb-билда:**
   - Переиспользуется уже присутствующая в `vendor-qrcode` библиотека `qrcode.react` и хук `useModalBehavior`, без новых npm-пакетов.

---

### [BUG-008] Рассинхронизация двух встроенных кошельков Privy при входе по Email (неверный адрес в Export Key и двойной клик Disconnect со сменой адреса) — [DEPLOYED]

- **Статус:** `[DEPLOYED]` (`2026-11-15`, Manifest TX ID: `6iaL2dNRMyg1BgORBUcHoZXVarmccBXIOFSLnoFW_h0` — в `main.jsx` оставлено нативное создание через `embeddedWallets.ethereum.createOnLogin: 'users-without-wallets'`; в `Header.jsx` полностью убран авто-`useEffect` с `createWallet()`, добавлен жёсткий ручной фоллбэк `handleManualCreateWallet` с проверкой `linkedAccounts` и `wallets`, реализованы per-user `localStorage`-ключи `mc_preferred_wallet_${user.id}` и `mc_hidden_wallets_${user.id}` с сохранением при `handleLogout`, автовыбор рабочего адреса по мемориалам/балансу через `publicClient` + скрытие пустых дублей из UI и `WalletSwitcher`, `exportWallet({ address })` и 1-кликовый сброс всех соединений Wagmi)
- **Приоритет:** `High`
- **Роут / Область:** Глобальная шапка (`Header.jsx`), конфигурация Privy / Wagmi (`main.jsx`), потоки аутентификации и управления встроенным кошельком по Email
- **Затронутые файлы:**
  - `frontend/src/main.jsx` (`L52-55`, `L59`)
  - `frontend/src/components/Header.jsx` (`L5-7`, `L34-43`, `L47-94`, `L334`, `L440`)
  - Связанные пакеты (проверено в `frontend/node_modules`): `@privy-io/react-auth@3.35.1` (`dist/dts/types-DuL6fcsz.d.ts`, `dist/esm/context-ByTn6ZrD.mjs`, `dist/esm/use-unlink-wallet-Byv4z5eL.mjs`, `dist/esm/privy-context-Bi6vqCPc.mjs`), `@privy-io/wagmi@4.0.14` (`dist/esm/useSyncPrivyWallets.mjs`, `dist/esm/toWalletConnectorId.mjs`, `dist/esm/WagmiProvider.mjs`)

- **Симптом:**
  При входе по Email через Privy в чистом браузере без wallet-расширений у пользователя оказываются два встроенных кошелька (`0xDbdb0d63BF3e23BDcd063a08B18Db0eEB932426a` и `0xFb6125CbB4C88C331f715ae6289705148Ab927A6`):
  1. В шапке отображается адрес `0xDbdb...426a`, но при нажатии `Export Key` модальное окно Privy (`exportWallet()`) открывает экспорт второго адреса — `0xFb61...27A6`.
  2. При первом нажатии `Disconnect` отображаемый адрес `0xDbdb...426a` сменяется на `0xFb61...27A6` (без кнопки `Export Key`), и полный выход происходит только после повторного клика `Disconnect`, меняя активный адрес при следующем входе.

- **Первопричина:**
  1. **Устаревшая конфигурация `embeddedWallets` в `frontend/src/main.jsx` (`L52-55`) и гонка `createWallet()` в `Header.jsx` (`L90-94`):**
     - В `main.jsx` используются плоские ключи Privy v1/v2 (`embeddedWallets: { createOnLogin: 'users-without-wallets', requireUserPasswordOnCreate: false }`), тогда как установленный `@privy-io/react-auth@3.35.1` ожидает вложенную схему v3 (`embeddedWallets.ethereum.createOnLogin`).
     - В `Header.jsx` (`L76-94`) `useEffect` вызывает `createWallet()` без ожидания флага готовности `useWallets()` (`ready`) и без проверки `user?.linkedAccounts`. При гидрации сессии это допускает создание/сосуществование двух встроенных кошельков (`walletIndex: 0` и `walletIndex: 1`).
  2. **Вызов `exportWallet()` без `{ address }` и отсутствие выбора активного embedded-кошелька в `Header.jsx` (`L76-94`, `L334`, `L440`):**
     - В `@privy-io/react-auth@3.35.1` (`exportWallet(options?: { address: string })`) при отсутствии `options?.address` всегда выбирается кошелёк с `walletIndex === 0` (`u(user).find(e => 0 === e.walletIndex)`), игнорируя текущий адрес из Wagmi (`wagmiAddress`) / шапки (`displayAddress`).
     - В `Header.jsx` кнопки `Export Key` на десктопе (`L334`) и в мобильном меню (`L440`) вызывают `exportWallet()` без аргументов; кроме того, `embeddedWallet` выбирается как первый элемент `wallets.find((w) => w.walletClientType === 'privy')` без привязки к `displayAddress`, и отсутствует UI для переключения при `wallets.length > 1`.
  3. **Неполный выход при первом клике `Disconnect` (`Header.jsx`, `L47-74`, `L76-94`, `main.jsx` `L59`):**
     - `@privy-io/wagmi@4.0.14` регистрирует отдельный коннектор Wagmi на каждый кошелёк (`io.privy.wallet.${address}`), а при `<WagmiProvider config={wagmiConfig}>` без `setActiveWalletForWagmi` не сбрасывает коннекторы при очистке `wallets` и не очищает `wagmiConfig.state.connections` на `logout()`.
     - `handleLogout` в `Header.jsx` (`L62`) вызывает `disconnect()` без указания коннектора — Wagmi отключает только текущий активный коннектор (`0xDbdb...426a`) и помечает `${connector.id}.disconnected` в storage, оставляя второй коннектор (`0xFb61...27A6`) активным в `wagmiConfig.state.connections`. Так как `isUserAuthenticated = Boolean(displayAddress) || (ready && authenticated)`, интерфейс остаётся авторизованным под вторым адресом и требует повторного клика `Disconnect`.

- **План исправления:**
  1. **Привести конфигурацию `embeddedWallets` в `frontend/src/main.jsx` к схеме Privy v3 и устранить повторное создание кошельков в `Header.jsx`:**
     - Заменить плоский конфиг на `embeddedWallets: { ethereum: { createOnLogin: 'users-without-wallets' }, showWalletUIs: false }` (или актуальный в `@privy-io/react-auth@3.35.1` формат `PrivyClientConfig['embeddedWallets']`, проверив `types-DuL6fcsz.d.ts` и поддержку `requireUserPasswordOnCreate` только если требуется).
     - В `Header.jsx` дождаться `ready` из `usePrivy()` и `ready` из `useWallets()`, проверять наличие embedded-кошелька в `wallets` и `user?.linkedAccounts` (и защититься ref-флагом от повторных вызовов за монтирование) перед вызовом `createWallet()`.
  2. **Синхронизировать `Export Key` и добавить переключение активного кошелька в `Header.jsx`:**
     - Сопоставлять активный `embeddedWallet` с `displayAddress` (или `wagmiAddress`) вместо безусловного `wallets.find((w) => w.walletClientType === 'privy')`, а `Export Key` показывать только если `displayAddress` принадлежит встроенному кошельку Privy (или выбранному активному Privy-кошельку).
     - Передавать `{ address: activeEmbeddedAddress }` в `exportWallet({ address: activeEmbeddedAddress })` в десктопном (`L334`) и мобильном (`L440`) меню.
     - При `privyEmbeddedWallets.length > 1` (или `wallets.length > 1`) отображать в дропдауне и мобильном меню компактный переключатель адресов с вызовом `setActiveWallet(wallet)` из `@privy-io/wagmi`.
  3. **Обеспечить полный выход с одного клика в `handleLogout` (`Header.jsx`):**
     - Использовать `useConnections()` / `useConfig()` (или `disconnectAsync`) из `wagmi`, чтобы при `handleLogout` явно отключать все активные коннекторы/соединения Wagmi (`connectors` / `connections`), затем вызывать `await logout()` в Privy и сбрасывать состояние меню/ошибок, чтобы `wagmiAddress` и `displayAddress` обнулялись с первого раза и не происходил автопереход на второй адрес.
  4. **Проверка ограничений Permaweb-билда:**
     - Изменения затрагивают только существующие импорты `@privy-io/react-auth`, `@privy-io/wagmi` и `wagmi`, без добавления новых npm-пакетов; при реализации отдельно проконтролировать бюджет чанков `<= 90 KB` (`npm run build`) и совместимость с HyperBEAM Blob Storage.

---

### [SEC-001] Строгая валидация Arweave URI/метаданных, безопасный JSON-загрузчик и изоляция ошибок карточек — [DEPLOYED]

- **ID:** `SEC-001`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: валидация Arweave TX ID и изоляция рендера карточек)
- **Приоритет:** `High` (Security / Metadata & UI Resilience)
- **Область:** Загрузка и санитаризация данных из Arweave (`/#/`, `/#/my`, `/#/memorial/:id`)
- **Затронутые файлы:**
  - `frontend/src/utils/arweave.js`
  - `frontend/src/components/ErrorBoundary.jsx`
  - `frontend/src/components/Gallery.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/MemorialPage.jsx`
  - `frontend/src/utils/photoPipeline.test.js`
- **Выполненное исправление:**
  1. В `arweave.js` введён строгий валидатор `ARWEAVE_TX_ID_RE = /^[A-Za-z0-9_-]{43}$/` с извлечением 43-символьного ID из `ar://`, `arweave.net` и `turbo-gateway.com` (legacy `mock_` разрешён только вне production). Полностью запрещён возврат произвольных `http://`, `https://` и `data:` URL для ончейн `_arweave_uri` и `metadata.image`; локальный оптимистичный кэш `mc_opt_ar_*` разрешён строго по ключу из собственного кэша.
  2. Реализованы `sanitizeMemorialMetadata(raw)` (проверка plain object, нормализация строковых полей с лимитами длины, фильтрация `attributes` через `Array.isArray`, строгая валидация `image`) и `fetchSafeArweaveJson(txId, { maxBytes: 65536, timeoutMs: 5000 })` (отклонение `text/html` и `image/svg+xml`, потоковый обрыв ответа при превышении 64 КБ, таймаут).
  3. В `ErrorBoundary.jsx` добавлен `<CardErrorBoundary>`, в который обёрнута каждая карточка `<MemorialCard>` в `Gallery.jsx` и `MyMemorials.jsx`.
  4. В `MemorialPage.jsx` ссылка `Decentralized Ledger ID` перенаправлена с прямого шлюза на `https://viewblock.io/arweave/tx/${txId}` (рендерится как ссылка только при `isValidArweaveTxId(arweaveTxId)`).
  5. Добавлены unit-тесты безопасности в `frontend/src/utils/photoPipeline.test.js`.
- **Проверка ограничений Permaweb-билда:**
  - Новые npm-пакеты не добавлялись; код совместим как с браузером/Vite, так и с Node ESM. Соблюдён лимит чанков `<= 90 KB` (`vite.config.js`) и `<= 95 KB` (`deploy-permaweb.mjs`).

---

### [SEC-002] Оптимизация и защита RPC/Fetch-слоя (`multicall`, обратная пагинация, отказ от дублирующих запросов) — [DEPLOYED]

- **ID:** `SEC-002`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: батчинг RPC и пагинация)
- **Приоритет:** `High` (Security / Availability & Load Control)
- **Область:** Чтение реестра мемориалов и метаданных (`useMemorials.js`, `Gallery.jsx`, `MyMemorials.jsx`, `MemorialCard.jsx`, `Header.jsx`)
- **Затронутые файлы:**
  - `frontend/src/utils/useMemorials.js`
  - `frontend/src/components/Gallery.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/Header.jsx`
- **Выполненное исправление:**
  1. `useMemorials.js` переведён на батчевый `publicClient.multicall` (размер батча 60 с фоллбэком на `readContract`) и обратную пагинацию от `memorial_count` вниз (начальная загрузка последних 24 мемориалов + кнопка дозагрузки старых `loadMore()`), а также ограничение параллелизма `fetchSafeArweaveJson` (до 6 одновременно).
  2. Отключён запрос Arweave-метаданных для скрытых в публичной галерее и неактивных записей.
  3. Удалены дублирующие `fetch`-запросы метаданных в `Gallery.jsx` и `MemorialCard.jsx` (переиспользуются уже загруженные и санитизированные метаданные), а также перенесены поля `candleExpiresAt`, `totalCandlesLit`, `reportWeight` в общий батч.
  4. В `Header.jsx` удалён избыточный цикл сканирования `memorials(1..count)` — используется `O(1)`-проверка `has_created_memorial`.
- **Проверка ограничений Permaweb-билда:**
  - Используются только существующие методы `wagmi`/`viem`; бандл остаётся в пределах лимита `<= 90 KB` / `<= 95 KB`.

---

### [SEC-003] Проверка сети (`ACTIVE_CHAIN.id`) в админ-действиях и явная привязка `chainId` в Wagmi-хуках — [DEPLOYED]

- **ID:** `SEC-003`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: проверка целевой сети в транзакциях)
- **Приоритет:** `High` (Security / Cross-Chain Transaction Safety)
- **Область:** Админ-модерация (`MemorialCard.jsx`) и чтение/отправка транзакций по всему приложению
- **Затронутые файлы:**
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/LightCandleModal.jsx`
  - `frontend/src/components/CreateMemorial.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/MemorialPage.jsx`
  - `frontend/src/components/ReportModal.jsx`
- **Выполненное исправление:**
  1. В `MemorialCard.jsx` действия администратора `handleAdminDismiss`, `handleAdminBan`, `handleAdminUnban` объединены через `executeAdminAction` с принудительной проверкой и переключением сети на `ACTIVE_CHAIN.id` и отправкой транзакции через `sendContractWithPrivyFallback` с `chainId: ACTIVE_CHAIN.id` (и отказом при неподдерживаемом `switchChain`).
  2. Явно передан `{ chainId: ACTIVE_CHAIN.id }` в `usePublicClient`, `useEstimateFeesPerGas`, `useBalance` и `useReadContract` во всех указанных компонентах.
- **Проверка ограничений Permaweb-билда:**
  - Объединение админ-логики в единый helper сократило дублирование кода; размеры чанков соответствуют лимиту `<= 90 KB` / `<= 95 KB`.

---

### [SEC-004] Единый хук `useActiveWallet()` и строгая привязка `Export Key` к отображаемому адресу — [DEPLOYED]

- **ID:** `SEC-004`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: консистентность активного кошелька)
- **Приоритет:** `Medium` (Security / Wallet & Auth Integrity)
- **Область:** Разрешение активного кошелька во всех компонентах UI и экспорт ключа Privy
- **Затронутые файлы:**
  - `frontend/src/hooks/useActiveWallet.js` *(новый файл)*
  - `frontend/src/components/Header.jsx`
  - `frontend/src/components/CreateMemorial.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/MemorialPage.jsx`
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/LightCandleModal.jsx`
  - `frontend/src/components/ReportModal.jsx`
- **Выполненное исправление:**
  1. Создан единый хук `useActiveWallet()` (`frontend/src/hooks/useActiveWallet.js`) с фильтрацией скрытых дублирующих embedded-кошельков по `userId`, учётом per-user выбора `mc_preferred_wallet_${userId}`, синхронизацией через событие `mc-wallet-state-sync` и защитой от устаревших коннекторов Privy.
  2. Хук подключён во всех семи указанных компонентах для единообразного определения `activeAddress` / `displayAddress`.
  3. В `Header.jsx` (через `useActiveWallet`) убран фоллбэк `|| embeddedWallet` из `activeEmbeddedWallet`: пункт `Export Key` показывается и срабатывает строго тогда, когда `displayAddress` совпадает с активным встроенным Privy-кошельком.
- **Проверка ограничений Permaweb-билда:**
  - Вынос логики в переиспользуемый хук не добавляет сторонних зависимостей и удерживает все JS-чанки в рамках `<= 90 KB` / `<= 95 KB`.

---

### [SEC-005] Удаление глобального ключа кошелька, изоляция черновика по владельцу и полная очистка при `handleLogout` — [DEPLOYED]

- **ID:** `SEC-005`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: гигиена сессии и очистка кэшей)
- **Приоритет:** `Medium` (Security / Session Hygiene & Shared Browser Isolation)
- **Область:** Выход из сессии, `localStorage` и `sessionStorage`
- **Затронутые файлы:**
  - `frontend/src/hooks/useActiveWallet.js`
  - `frontend/src/components/Header.jsx`
  - `frontend/src/components/CreateMemorial.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/LightCandleModal.jsx`
  - `frontend/src/components/ReportModal.jsx`
  - `frontend/src/utils/arweave.js`
- **Выполненное исправление:**
  1. Полностью удалено чтение/запись глобального ключа `mc_preferred_wallet_address`; используется только привязанный к пользователю `mc_preferred_wallet_${userId}` (старые глобальные ключи подчищаются при монтировании/выходе).
  2. Черновик `draft_memorial` в `CreateMemorial.jsx` привязан к текущему адресу владельца (`draft_memorial_${owner}`).
  3. В `Header.jsx` функция `handleLogout` дополнительно очищает `draft_memorial*`, оптимистичный кэш `mc_opt_ar_*` и кэш эпитафий `mc_epitaph_*` (`clearOptimisticArweaveCache()`), сбрасывает React Query кэш (`queryClient.clear()`) и выставляет флаг `sessionStorage` `mc_manual_disconnect = '1'` (сбрасываемый только при явном действии подключения или переходе сессии к `authenticated`), предотвращая самопроизвольное переподключение внешнего кошелька.
- **Проверка ограничений Permaweb-билда:**
  - Используются только нативные Web Storage API и существующий `queryClient`; бюджет чанков `<= 90 KB` / `<= 95 KB` не нарушен.

---

### [SEC-006] Усиление `deploy-permaweb.mjs`: защита от симлинков/path traversal и валидация возвращённых Arweave TX ID — [DEPLOYED]

- **ID:** `SEC-006`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: целостность сборки и манифеста)
- **Приоритет:** `Medium` (Security / Build & Deploy Pipeline Integrity)
- **Область:** Пайплайн деплоя в Arweave Permaweb
- **Затронутые файлы:**
  - `frontend/scripts/deploy-permaweb.mjs`
- **Выполненное исправление:**
  1. В `walkFiles` запрещены символические ссылки и добавлена проверка `fs.realpathSync`, гарантирующая, что ни один путь не выходит за пределы `fs.realpathSync(DIST_DIR)`.
  2. В `uploadDataItemWithRetry` добавлена проверка совпадения возвращённого шлюзом `result?.id` с локально подписанным `id` (`if (result?.id && result.id !== id) throw new Error(...)`) и валидация обоих идентификаторов регулярным выражением `ARWEAVE_TX_ID_RE` (`/^[A-Za-z0-9_-]{43}$/`).
  3. При чтении `.permaweb-upload-cache.json` все сохранённые TX ID валидируются по `ARWEAVE_TX_ID_RE`.
- **Проверка ограничений Permaweb-билда:**
  - Серверный Node.js-скрипт деплоя; не включается в клиентский бандл `frontend/dist/`. Подтверждена работа через `--dry-run` и боевой деплой в Arweave (`Manifest TX ID: 78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90`).

---

### [SEC-007] Очистка репозитория, валидация `:id` маршрута, скрытие stack trace и блокировка SVG-файлов при загрузке — [DEPLOYED]

- **ID:** `SEC-007`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: валидация ввода и фильтрация медиа)
- **Приоритет:** `Low` (Security / Input Validation & Defense in Depth)
- **Область:** Гигиена репозитория, обработка ошибок UI и загрузка изображений
- **Затронутые файлы:**
  - `get_sol_key.py` *(удалён из репозитория)*
  - `frontend/src/components/MemorialPage.jsx`
  - `frontend/src/components/ErrorBoundary.jsx`
  - `frontend/src/components/CreateMemorial.jsx`
  - `frontend/src/utils/photoPipeline.js`
  - `frontend/src/utils/arweave.js`
- **Выполненное исправление:**
  1. Удалён неиспользуемый вспомогательный скрипт `get_sol_key.py`.
  2. В `MemorialPage.jsx` добавлена строгая проверка `/^[1-9]\d*$/` перед вызовом `BigInt(id)`, отключающая контрактовые запросы и показывающая штатный экран `Memorial Not Found` при невалидном ID маршрута.
  3. В `ErrorBoundary.jsx` вывод `error` и `error.stack` скрыт за `import.meta.env?.DEV`, а пользователю предоставлена кнопка `Return to Gallery`.
  4. В `CreateMemorial.jsx`, `photoPipeline.js` и `arweave.js` заблокированы `image/svg+xml` и буферы с сигнатурами `<svg` / `<?xml` (`isSvgOrXmlBuffer`), а в `<input type="file">` оставлены только безопасные растровые форматы из `ALLOWED_IMAGE_MIMES`.
- **Проверка ограничений Permaweb-билда:**
  - Изменения минимальны; размер клиентских чанков остаётся в пределах `<= 90 KB` / `<= 95 KB`.

---

### [SEC-008] Исправление CI-переменной WalletConnect, удаление `/switch/i`, `Referrer-Policy` и dev-ограничение debug-логов — [DEPLOYED]

- **ID:** `SEC-008`
- **Статус:** `[DEPLOYED]` (`2026-11-20`, Manifest TX ID: `78i12A7i-KSzFnhrjUuQKczYsEVbWW7iUtnep5BmO90` — Волна 1 безопасности: CI-конфигурация, мобильные модалки и приватность)
- **Приоритет:** `Low` (Security Hygiene / Privacy & UX Reliability)
- **Область:** CI/CD конфигурация, мобильные модалки кошельков, HTTP/HTML метаданные и логирование
- **Затронутые файлы:**
  - `.github/workflows/deploy.yml`
  - `frontend/src/utils/mobileWallet.js`
  - `frontend/index.html`
  - `frontend/src/components/MemorialPage.jsx`
- **Выполненное исправление:**
  1. В `.github/workflows/deploy.yml` имя переменной исправлено с `VITE_WC_PROJECT_ID` на `VITE_WALLETCONNECT_PROJECT_ID` в соответствии с `frontend/src/config/chains.js`.
  2. В `frontend/src/utils/mobileWallet.js` из `closeStuckPrivyModalIfConnected` удалено сопоставление `/switch/i`, чтобы модальное окно переключения сети не закрывалось автоматически.
  3. В `frontend/index.html` добавлен тег `<meta name="referrer" content="no-referrer" />` для защиты URL-фрагментов/переходов при обращении к внешним шлюзам и обозревателям.
  4. В `frontend/src/components/MemorialPage.jsx` отладочный `console.log('🕯️ DEBUG CANDLE:')` ограничен проверкой `import.meta.env.DEV`.
- **Проверка ограничений Permaweb-билда:**
  - Незначительный прирост `index.html` (+45 байт); `dist/index.html` и все JS-чанки строго укладываются в лимиты Permaweb `<= 90 KB` / `<= 95 KB`.

---

### [BUG-009] Пустые серые прямоугольники вместо фото в `Gallery` после перехода со страницы мемориала (гонка состояния `<img>`, ленивый рендер в Firefox и отсутствие fallback-шлюзов Arweave) — [DEPLOYED]

- **ID:** `BUG-009`
- **Статус:** `[DEPLOYED]` (`2026-12-01`, Manifest TX ID: `Sk3vuLRy_Rj6A0j_Srghr-SFL9evoo1teHoygw3PNMc` — исправлена синхронизация состояния `<img>` и добавлена проверка `imgRef.current.complete && imgRef.current.naturalWidth > 0` в `MemorialCard.jsx`, реализован многошлюзовый fallback `turbo-gateway.com` → `arweave.net` → `g8way.io` для JSON и изображений при сохранении валидации 43-символьного TX ID из `SEC-001`, убран `loading="lazy"`, исправлен флаг `isMetadataLoaded` в `useMemorials.js`, унифицирована передача `metadata` / `isMetadataLoaded` / `arweaveTxId` в `Gallery.jsx` и `MyMemorials.jsx`)
- **Приоритет:** `High` (Rendering / Media Reliability & Arweave Gateway Resilience)
- **Роут / Область:** Общая галерея `/#/` (`Gallery.jsx`), `My Memorials` `/#/my` (`MyMemorials.jsx`), карточка `MemorialCard.jsx`, загрузка данных (`useMemorials.js`, `arweave.js`)
- **Затронутые файлы:**
  - `frontend/src/utils/arweave.js`
  - `frontend/src/utils/useMemorials.js`
  - `frontend/src/components/Gallery.jsx`
  - `frontend/src/components/MyMemorials.jsx`
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/utils/photoPipeline.test.js`

- **Симптом:**
  При переходе со страницы мемориала в общую `Gallery` метаданные из Arweave подгружаются (отображаются имя, годы жизни, порода и фильтры), но области фото на карточках остаются пустыми серыми прямоугольниками, а в консоли Firefox появляется `OpaqueResponseBlocking`; после перехода в `My Memorials` и возврата в `Gallery` фотографии появляются.

- **Первопричина:**
  1. **Перезапись состояния загруженного кэшированного `<img>` и отсутствие проверки `imgRef.current?.complete` (`MemorialCard.jsx`):** `useMemorials.js` предзагружает метаданные до сброса `isLoading`, поэтому `MemorialCard` монтируется уже с готовым `initialMeta` и строкой `displayImageUrl`. Пассивный `useEffect` после коммита безусловно сбрасывал `setIsImageLoaded(false)` и `setHasImageError(false)`: если браузер синхронно подставлял фото из кэша во время коммита (или после посещения страницы мемориала), повторный `onLoad` уже не приходил, а проверка `imgRef.current?.complete && imgRef.current?.naturalWidth > 0` отсутствовала — картинка навсегда оставалась с `opacity-0` под серым скелетоном `animate-pulse`.
  2. **Разное поведение `loading="lazy"` + `opacity-0` в Firefox между `Gallery` и `My Memorials`:** в `Gallery.jsx` под шапкой с Hero (`min-h-[80vh]`) и блоком доверия карточки монтируются глубоко ниже первого экрана с `loading="lazy"` и `opacity-0`, где Firefox откладывает декодирование при `ScrollToTop`, тогда как в `MyMemorials.jsx` карточки сразу находятся в видимом viewport и прогревают HTTP-кэш браузера.
  3. **Одиночный шлюз Arweave, `OpaqueResponseBlocking` и неполный `onError` (`MemorialCard.jsx`, `arweave.js`, `useMemorials.js`):** при возврате временного/некорректного не-image ответа (или 429/502/503 после редиректа с `turbo-gateway.com`) Firefox блокировал ответ (`OpaqueResponseBlocking`) и вызывал `onError`. В `MemorialCard` не было перебора доверенных Arweave-шлюзов (`turbo-gateway.com` → `arweave.net` → `g8way.io`), а `onError` переключался только на внешний `PLACEHOLDER` (`images.unsplash.com`). Кроме того, `useMemorials.js` ставил `isMetadataLoaded: true` даже когда `fetchSafeArweaveJson` возвращал `null`, блокируя повторную загрузку в карточке; в `Gallery.jsx` не передавались прямые пропсы `metadata` / `isMetadataLoaded`, а в `MyMemorials.jsx` передавался `arweaveTxId={mem.arweaveTxId}` (undefined) вместо fallback на `mem.arweaveUri`.

- **Выполненное исправление:**
  1. **`frontend/src/utils/arweave.js`:** добавлены `TRUSTED_ARWEAVE_GATEWAYS` (`turbo-gateway.com`, `arweave.net`, `g8way.io`), расширен `extractArweaveTxId` для `g8way.io` со строгим сохранением `ARWEAVE_TX_ID_RE = /^[A-Za-z0-9_-]{43}$/` (`SEC-001`), реализованы `getArweaveGatewayUrls` и `resolveSafeArweaveImageCandidates`, добавлен fallback по шлюзам и ограниченный по сессии кэш `validatedMetadataCache` в `fetchSafeArweaveJson` (с очисткой в `clearOptimisticArweaveCache`).
  2. **`frontend/src/utils/useMemorials.js`, `Gallery.jsx`, `MyMemorials.jsx`:** `isMetadataLoaded` выставляется в `true` только при успешной загрузке `metadata` (или преднамеренном пропуске), а в `<MemorialCard>` унифицированно передаются `metadata`, `isMetadataLoaded` и `arweaveTxId`.
  3. **`frontend/src/components/MemorialCard.jsx`:** синхронный сброс состояния изображения/шлюза (`gatewayIdx`, `allGatewaysFailed`, `placeholderFailed`, `isImageLoaded`) при изменении `metadata?.image` / `arweaveUri` / `tokenId`, проверка `imgRef.current?.complete && imgRef.current?.naturalWidth > 0` в `useEffect`, отказ от `loading="lazy"` (`decoding="async"` + `key={displayImageUrl}`), поочерёдный перебор шлюзов в `onError`, затем `PLACEHOLDER` и встроенный тёплый fallback-портрет (`showInlinePortrait`), если заблокированы все внешние URL.
  4. **`frontend/src/utils/photoPipeline.test.js`:** добавлены unit-тесты на порядок шлюзов, сохранение `SEC-001` валидации и fallback `fetchSafeArweaveJson`.

- **Проверка ограничений Permaweb-билда:**
  - Новые npm-пакеты не добавлялись; подтверждено прохождение `node --test src/utils/photoPipeline.test.js`, `npm run lint` (`0 errors`), `npm run build` и `node scripts/deploy-permaweb.mjs --dry-run` (все чанки `<= 95 KB`).

---

### [SEO-001] Google Search Console, мета-теги, Canonical и Open Graph / Twitter Card в `index.html` — [DEPLOYED]

- **ID:** `SEO-001`
- **Статус:** `[DEPLOYED]` (`2026-12-01`, Manifest TX ID: `Sk3vuLRy_Rj6A0j_Srghr-SFL9evoo1teHoygw3PNMc` — добавлена верификация Google Search Console, статические `<title>`, `description`, `canonical`, полный блок Open Graph и Twitter Card с JPEG-превью `https://memorychain.ar.io/og-preview.jpg`, а также подключён `./favicon.svg`)
- **Приоритет:** `Medium` (SEO / Social Previews & Search Indexing)
- **Роут / Область:** Корневой HTML (`frontend/index.html`)
- **Затронутые файлы:**
  - `frontend/index.html`
- **Выполненное исправление:**
  1. Добавлен мета-тег подтверждения `<meta name="google-site-verification" content="zZxGjMxtTEvFTIbi91AACdmF1g3ZkdXIGVTaugi71SU" />`.
  2. Прописаны статические `<title>` и `<meta name="description">` о вечном децентрализованном мемориале для питомцев на Arweave Permaweb и Base без подписок, а также `<link rel="canonical" href="https://memorychain.ar.io/" />`.
  3. Настроены мета-теги Open Graph (`og:type`, `og:url`, `og:site_name`, `og:title`, `og:description`, `og:image`, `og:image:type="image/jpeg"`, `og:image:width="1200"`, `og:image:height="630"`, `og:image:alt`) и Twitter Card (`summary_large_image`) с абсолютным JPEG URL `https://memorychain.ar.io/og-preview.jpg`.
  4. Иконка вкладки переключена на `./favicon.svg`.

---

### [SEO-002] Файлы индексации `robots.txt` и `sitemap.xml` для Permaweb — [DEPLOYED]

- **ID:** `SEO-002`
- **Статус:** `[DEPLOYED]` (`2026-12-01`, Manifest TX ID: `Sk3vuLRy_Rj6A0j_Srghr-SFL9evoo1teHoygw3PNMc` — созданы `frontend/public/robots.txt` и `frontend/public/sitemap.xml`, а также добавлен MIME-тип `.xml` в `deploy-permaweb.mjs`)
- **Приоритет:** `Medium` (SEO / Crawler Discovery)
- **Роут / Область:** Публичная статика (`frontend/public/`) и скрипт упаковки манифеста (`frontend/scripts/deploy-permaweb.mjs`)
- **Затронутые файлы:**
  - `frontend/public/robots.txt` *(новый файл)*
  - `frontend/public/sitemap.xml` *(новый файл)*
  - `frontend/scripts/deploy-permaweb.mjs`
- **Выполненное исправление:**
  1. Создан `frontend/public/robots.txt` (`User-agent: *`, `Allow: /`, `Sitemap: https://memorychain.ar.io/sitemap.xml`).
  2. Создан `frontend/public/sitemap.xml` с корневым каноническим URL `https://memorychain.ar.io/`.
  3. В `MIME_BY_EXT` скрипта `deploy-permaweb.mjs` добавлено сопоставление `'.xml': 'application/xml; charset=utf-8'`.

---

### [SEO-003] Перенос Web2-ассетов в Permaweb, замена favicon Vite и удаление неиспользуемого `WALLETCONNECT_METADATA` — [DEPLOYED]

- **ID:** `SEO-003`
- **Статус:** `[DEPLOYED]` (`2026-12-01`, Manifest TX ID: `Sk3vuLRy_Rj6A0j_Srghr-SFL9evoo1teHoygw3PNMc` — Hero-обложка сжата в `hero-bg.webp` и `og-preview.jpg` строго `<= 85 KB`, дефолтный favicon Vite заменён на логотип огонька свечи, убраны внешние ссылки `images.unsplash.com` / `lh3.googleusercontent.com` и удалён неиспользуемый `WALLETCONNECT_METADATA`)
- **Приоритет:** `High` (Permaweb Self-Containment & Performance)
- **Роут / Область:** Статические медиаресурсы, `Gallery.jsx`, `MemorialCard.jsx`, `MemorialPage.jsx`, `chains.js`
- **Затронутые файлы:**
  - `frontend/public/hero-bg.webp` *(новый файл, 1040×580, <= 85 KB)*
  - `frontend/public/og-preview.jpg` *(новый файл, 1200×630, <= 85 KB)*
  - `frontend/public/favicon.svg` *(обновлён)*
  - `frontend/src/components/MemorialFallbackPortrait.jsx` *(новый файл)*
  - `frontend/src/components/Gallery.jsx`
  - `frontend/src/components/MemorialCard.jsx`
  - `frontend/src/components/MemorialPage.jsx`
  - `frontend/src/config/chains.js`
- **Выполненное исправление:**
  1. Исходная Hero-обложка загружена и сжата в два локальных файла в `frontend/public/` строго в лимите `<= 85 KB`: `hero-bg.webp` (`./hero-bg.webp` в `Gallery.jsx`) и `og-preview.jpg` (`1200×630` JPEG для превью в соцсетях).
  2. Внешние fallback-ссылки `images.unsplash.com` полностью удалены из `MemorialCard.jsx` и `MemorialPage.jsx` — вместо них используется общий встроенный SVG/React-компонент `MemorialFallbackPortrait.jsx` без сторонних запросов (а в `MemorialPage.jsx` также подключён многошлюзовый перебор Arweave-шлюзов `resolveSafeArweaveImageCandidates` и проверка `portraitImgRef.current?.complete`).
  3. Фиолетовый логотип Vite в `frontend/public/favicon.svg` заменён на компактный минималистичный SVG огонька свечи Memory Chain в тёплой золотисто-терракотовой палитре.
  4. Из `frontend/src/config/chains.js` удалён неиспользуемый экспорт `WALLETCONNECT_METADATA`.
- **Проверка ограничений Permaweb-билда:**
  - `frontend/vite.config.js` (CSP и настройки чанкования) не изменялся; все новые файлы и JS-чанки проходят `deploy-permaweb.mjs --dry-run` (`<= 95 KB`).
