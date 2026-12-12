// games.js: what is special about the Games list (Steam; price history and keys: IsThereAnyDeal).
// Everything else (rows, swipe, rating pop-up, sort, filter) is in lists.js.
// Steam can't be asked directly from a web app, so requests go through the small
// helper on Cloudflare (steam-helper.js); its address is saved in Settings.
// Uses MY_STATUSES from series.js and shortDate from anime.js.

const STEAM_IMG = "https://shared.akamai.steamstatic.com/store_item_assets/";
const STEAM_STORE = "https://store.steampowered.com/";
const STEAM_GAME_TYPES = [0, 2]; // Steam's codes for games and mods (leaves out DLC, music, demos…)

// The helper's address from Settings, tidied up: "https://….workers.dev" without a "/" at the end.
function steamHelperAddress() {
  const text = (loadApiKeys().steam || "").trim().replace(/\/+$/, "");
  return text && !/^https?:\/\//.test(text) ? "https://" + text : text;
}

// Ask Steam through the helper and turn problems into plain-English messages.
async function steamJson(path, params, headers = {}) {
  let url;
  try {
    url = new URL(steamHelperAddress() + path);
  } catch (e) {
    throw new Error("The Steam helper's address looks wrong. Check it in ☰ → Settings.");
  }
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("cc", steamCountry()[0]); // prices for the country chosen in Settings

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000); // give up after 20 seconds
  let response, data = null;
  try {
    response = await fetch(url, { signal: controller.signal, headers });
    try { data = await response.json(); } catch (e) {}
  } catch (e) {
    throw new Error(navigator.onLine
      ? "Couldn't reach the Steam helper. Check its address in ☰ → Settings."
      : "No internet connection.");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !data) {
    throw new Error((data && data.error) || `Steam helper problem (error ${response.status}). Try again later.`);
  }
  return data;
}

// Steam's info about several games at once: a Map of id -> info.
async function steamItems(ids) {
  const data = await steamJson("/items", { ids: ids.join(",") });
  const items = (data.response && data.response.store_items) || [];
  return new Map(items.filter((m) => m.success === 1 && m.name).map((m) => [m.appid, m]));
}

// ---------- Steam's info in our own shape ----------

// A tall picture if the game has one, otherwise the wide one.
function steamPicture(m) {
  const a = m.assets || {};
  const file = a.library_capsule || a.header;
  return file && a.asset_url_format ? STEAM_IMG + a.asset_url_format.replace("${FILENAME}", file) : null;
}

// The release date as "YYYY-MM-DD" ("" if the game isn't out yet).
function steamReleaseDate(m) {
  const r = m.release || {};
  const time = r.original_release_date || r.steam_release_date;
  return time && !r.is_coming_soon && !m.is_coming_soon ? dayOf(time * 1000) : "";
}

// "2 880,00₸" -> "2 880.00₸": decimals with a dot, not a comma.
function dotDecimals(text) {
  return (text || "").replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2");
}

// One version of a game in our own shape.
function editionFrom(o) {
  return {
    id: o.packageid,
    title: o.purchase_option_name,
    cents: Number(o.final_price_in_cents) || 0,
    priceText: dotDecimals(o.formatted_final_price),
    discount: o.discount_pct || 0,
    oldPriceText: o.discount_pct > 0 ? dotDecimals(o.formatted_original_price) : ""
  };
}

// The price, discount, editions and bundles.
function steamOffers(m) {
  const options = (m.purchase_options || []).filter((o) => o.package_group === "default" || !o.package_group);
  const isBundle = (o) => !!o.bundleid || o.included_game_count > 1;
  // The game's own price: Steam's suggestion, unless that is a bundle.
  const best = m.best_purchase_option;
  const own = best && !isBundle(best) ? best : options.find((o) => !isBundle(o));
  const isFree = !!m.is_free;
  const discount = (own && own.discount_pct) || 0;
  const sale = own && own.active_discounts && own.active_discounts[0];
  const bundles = options.filter(isBundle).map((o) => ({
    key: o.bundleid ? `b${o.bundleid}` : `p${o.packageid}`, // how to ask the helper what's inside
    title: o.purchase_option_name,
    cents: Number(o.final_price_in_cents) || 0,
    percent: o.bundle_discount_pct || 0,                  // the bundle's own discount
    wholeOnly: !o.bundleid || !!o.must_purchase_as_set,   // can't be bought without the parts you own
    price: dotDecimals(o.formatted_final_price),
    discount: o.combined_discount_pct || o.discount_pct || o.bundle_discount_pct || 0,
    games: o.included_game_count || 0,
    url: STEAM_STORE + (o.bundleid ? `bundle/${o.bundleid}/` : `sub/${o.packageid}/`)
  }));
  const onSale = !isFree && discount > 0;
  // Every version of the game on sale by itself ("Standard", "Complete Edition", …).
  const editions = options.filter((o) => !isBundle(o)).map(editionFrom);
  return {
    editionTitle: own ? own.purchase_option_name || "" : "", // which version the price is for
    editions,
    isFree,
    price: isFree ? 0 : own ? Number(own.final_price_in_cents) / 100 : null, // for sorting; null = unavailable
    priceText: own && !isFree ? dotDecimals(own.formatted_final_price) : "",
    oldPriceText: onSale ? dotDecimals(own.formatted_original_price) : "",
    discount: onSale ? discount : isFree || !own ? null : 0,
    saleEnds: onSale && sale && sale.discount_end_date ? dayOf(sale.discount_end_date * 1000) : "",
    bundles,
    offers: [onSale && "On sale", bundles.length && "In a bundle", isFree && "Free"].filter(Boolean) // for the filter
  };
}

const NO_OFFERS = { editionTitle: "", editions: [], isFree: false, price: null, priceText: "", oldPriceText: "", discount: null, saleEnds: "", bundles: [], offers: [] };

// ---------- Price and bundles on screen ----------

function priceLabel(item) {
  return item.isFree ? "Free" : dotDecimals(item.priceText) || "Price unavailable";
}

// Right side of a Play later row: "$12.49", "Free", "Price unavailable" (the discount is a tag) or "Owned".
function gamePriceNode(item) {
  return el("span", { class: "price" }, ownsApp(item.id) ? "Owned" : priceLabel(item));
}

// In the details: "$12.49 (−50%, was $24.99, until 15 Dec 2026)"
function priceDetails(item) {
  if (!(item.discount > 0)) return priceLabel(item);
  const parts = [`−${item.discount}%`];
  if (item.oldPriceText) parts.push(`was ${item.oldPriceText}`);
  if (item.saleEnds) parts.push(`until ${formatDate(item.saleEnds)}`);
  return `${priceLabel(item)} (${parts.join(", ")})`;
}

// "$7.49 −75% (was $29.99)", for a game or an edition.
function addPrice(node, x) {
  node.append(priceLabel(x));
  if (x.discount > 0) {
    node.append(" ", el("span", { class: "price-off" }, `−${x.discount}%`), x.oldPriceText ? ` (was ${x.oldPriceText})` : "");
  }
  return node;
}

// In the details: every edition with its price (only if there's more than one).
function editionsNode(item) {
  const editions = item.editions || [];
  if (editions.length < 2) return null;
  return el("div", {}, ...editions.map((e) => addPrice(el("div", {}, `${e.title} · `), e)));
}

// ---------- Money in your country's currency ----------
// Steam's own prices arrive already written out (like "2 880,00₸"); totals are written here.

const COUNTRIES = [
  // code, name, currency, how numbers are written there
  ["AU", "Australia", "AUD", "en-AU"], ["BR", "Brazil", "BRL", "pt-BR"], ["CA", "Canada", "CAD", "en-CA"],
  ["CN", "China", "CNY", "zh-CN"], ["DE", "Germany (euro)", "EUR", "de-DE"], ["IN", "India", "INR", "en-IN"],
  ["JP", "Japan", "JPY", "ja-JP"], ["KZ", "Kazakhstan", "KZT", "ru-KZ"], ["PL", "Poland", "PLN", "pl-PL"],
  ["RU", "Russia", "RUB", "ru-RU"], ["TR", "Turkey", "USD", "en-US"], ["UA", "Ukraine", "UAH", "uk-UA"],
  ["GB", "United Kingdom", "GBP", "en-GB"], ["US", "United States", "USD", "en-US"]
];

// The country chosen in Settings (United States if none).
function steamCountry() {
  const code = loadApiKeys().country || "US";
  return COUNTRIES.find((c) => c[0] === code) || COUNTRIES.find((c) => c[0] === "US");
}

// 288000 -> "2 880,00 ₸" (Steam counts in hundredths, like cents).
function formatMoney(cents, currency) {
  const [, , mine, locale] = steamCountry();
  try {
    return dotDecimals(new Intl.NumberFormat(locale, { style: "currency", currency: currency || mine }).format(cents / 100));
  } catch (e) {
    return `${(cents / 100).toFixed(2)} ${currency || mine}`;
  }
}

// ---------- What packages contain (editions, passes) ----------

const packageCache = new Map(); // package number -> Promise of the Steam numbers inside (null = unknown)

// Ids -> a Map of package number -> list of Steam numbers inside. 50 per request.
function packageContents(ids) {
  const missing = [...new Set(ids)].filter((id) => !packageCache.has(id));
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const request = steamJson("/packages", { ids: chunk.join(",") }).then((data) =>
      new Map(((data.response && data.response.store_items) || []).map((s) => [s.id, s.included_appids || null])));
    for (const id of chunk) {
      const one = request.then((found) => found.get(id) || null);
      packageCache.set(id, one);
      one.catch(() => packageCache.delete(id)); // failed: try again next time
    }
  }
  return Promise.all(ids.map((id) => packageCache.get(id)))
    .then((lists) => new Map(ids.map((id, i) => [id, lists[i]])));
}

// What one edition contains, as far as Steam says: { hasGame, dlc: [Steam numbers], known }.
// If Steam lists only the game itself, it may still contain DLC (Steam doesn't always say).
function autoEditionInfo(item, apps) {
  if (!apps) return { hasGame: true, dlc: [], known: false };
  const hasGame = apps.includes(item.id);
  const dlc = apps.filter((id) => id !== item.id);
  return { hasGame, dlc, known: !hasGame || dlc.length > 0 };
}

// Your own ticks win over Steam's info (item.editionDlc: { edition number: { game, dlc } }).
function editionInfo(item, e, apps) {
  const manual = (item.editionDlc || {})[e.id];
  if (Array.isArray(manual)) return { hasGame: true, dlc: manual, known: true }; // saved by an older version
  if (manual) return { hasGame: manual.game !== false, dlc: manual.dlc || [], known: true };
  return autoEditionInfo(item, apps);
}

function editionContents(item) {
  const ids = (item.editions || []).map((e) => e.id).filter(Boolean);
  return ids.length > 1 ? packageContents(ids).catch(() => new Map()) : Promise.resolve(new Map());
}

// ---------- Bundles section (bottom of the details; each bundle opens on tap) ----------

const bundleCache = new Map();      // bundle key -> Promise of the games inside (kept while the app is open)
const openBundlesBy = new Map();    // game id -> set of open bundle keys

function loadBundle(key) {
  if (bundleCache.has(key)) return bundleCache.get(key);
  const promise = steamJson("/bundle", { key }).then((data) => {
    const m = ((data.response && data.response.store_items) || [])[0];
    const apps = (m && m.included_items && m.included_items.included_apps) || [];
    if (!apps.length) throw new Error("Steam didn't list what's inside.");
    const packages = m.included_items.included_packages || [];
    return apps.map((a) => {
      // The version of this game that the bundle uses (it can differ from the one Steam highlights).
      const pack = packages.find((p) => (p.included_appids || []).length === 1 && p.included_appids[0] === a.appid);
      const option = pack && [pack.best_purchase_option, ...(pack.purchase_options || [])]
        .find((o) => o && o.packageid === pack.id);
      return Object.assign({ id: a.appid, title: a.name, type: a.type || 0 }, steamOffers(a),
        { inBundle: option ? editionFrom(option) : null });
    });
  });
  bundleCache.set(key, promise);
  promise.catch(() => bundleCache.delete(key)); // failed: try again next time
  return promise;
}

function bundlesSection(item) {
  const bundles = [...(item.bundles || [])].sort((a, b) => (a.cents || 0) - (b.cents || 0)); // cheapest first
  if (!bundles.length) return [];
  if (!openBundlesBy.has(item.id)) openBundlesBy.set(item.id, new Set());
  const open = openBundlesBy.get(item.id);
  const section = el("div", { class: "seasons" }, el("h4", {}, "Bundles"));
  for (const b of bundles) {
    const block = el("div");
    const key = b.key || b.url;
    function draw() {
      const isOpen = open.has(key);
      // Title on the left (at most 60% wide), price and discount always on the right.
      block.replaceChildren(el("button", {
        type: "button", class: "season-btn related-btn",
        onclick: () => {
          if (isOpen) open.delete(key);
          else open.add(key);
          draw();
        }
      },
      el("span", { class: "bundle-title" }, (isOpen ? "▾ " : "▸ ") + b.title),
      el("span", { class: "bundle-right" }, dotDecimals(b.price),
        ...(b.discount > 0 ? [" (", el("span", { class: "price-off" }, `−${b.discount}%`), ")"] : []))));
      if (isOpen) block.append(bundleDetails(b));
    }
    draw();
    section.append(block);
  }
  return [section];
}

// One opened bundle: games, then DLC, with prices, and what you save. Things you own cost nothing.
function bundleDetails(b) {
  const contents = el("div", {}, el("span", { class: "hint" }, "Loading…"));
  const body = el("div", { class: "season-body" }, contents,
    el("a", { href: b.url, target: "_blank", rel: "noopener" }, "Open on Steam"));
  if (!b.key) { // saved before bundles could be opened; refreshed as soon as Steam answers
    contents.replaceChildren();
    return body;
  }
  loadBundle(b.key).then(async (games) => {
    // Which editions really contain each game, to find cheaper ways to buy it.
    const editionIds = games.filter((g) => STEAM_GAME_TYPES.includes(g.type))
      .flatMap((g) => (g.editions || []).map((e) => e.id)).filter(Boolean);
    const appsById = editionIds.length ? await packageContents(editionIds).catch(() => new Map()) : new Map();

    contents.replaceChildren();
    const saved = new Map(current.items.map((i) => [i.id, i]));
    const rows = { games: [], dlc: [] };
    for (const g of games) {
      const entry = saved.get(g.id);
      const isGame = STEAM_GAME_TYPES.includes(g.type);
      // Show the edition the bundle uses, with its price.
      const used = g.inBundle && !g.isFree ? g.inBundle : g;
      const ownCents = g.price === null ? null : Math.round(g.price * 100);
      g.shownCents = used === g ? ownCents : used.cents;
      // The cheapest way to buy it by itself: any edition that contains it.
      const prices = [g.shownCents, ownCents];
      if (isGame) {
        for (const e of g.editions || []) {
          const apps = appsById.get(e.id);
          if (apps && apps.includes(g.id)) prices.push(e.cents);
        }
      }
      const known = prices.filter((c) => c !== null && c !== undefined);
      g.cheapestCents = known.length ? Math.min(...known) : null;

      const price = el("div", { class: "hint bundle-price" });
      if (ownsApp(g.id)) price.append(el("strong", {}, "Owned"));
      else addPrice(price, used);
      if (entry) price.append(entry.list === "mine" ? " · In My list" : " · In Play later");
      rows[isGame ? "games" : "dlc"].push(el("div", { class: "bundle-game" },
        el("div", {}, isGame ? used.title : g.title, price),
        // Games: add to a list (it then asks if you own it). DLC: mark as owned.
        !isGame ? ownButton(g.id)
          : !entry ? el("button", { type: "button", class: "link-btn", onclick: () => openQuickAddModal(LIST_CONFIGS.games, g.id, g.title) }, "+ Add")
          : null));
    }
    if (rows.games.length) contents.append(el("h5", { class: "group-label" }, `Games (${rows.games.length})`), ...rows.games);
    if (rows.dlc.length) contents.append(el("h5", { class: "group-label" }, `DLC (${rows.dlc.length})`), ...rows.dlc);

    const left = games.filter((g) => !ownsApp(g.id)); // what you don't own yet
    if (!left.length) {
      contents.append(el("div", { class: "my-row" }, el("strong", {}, "You own everything in this bundle.")));
      return;
    }
    const partOwned = left.length < games.length;
    if (partOwned && b.wholeOnly) {
      contents.prepend(el("div", { class: "my-row" },
        `Steam sells this one only as a whole, so you may have to pay the full price (${dotDecimals(b.price)}).`));
    }
    // Only when everything left has its own price, otherwise the sum would be misleading.
    if (!b.cents || !left.every((g) => g.shownCents !== null)) return;
    const total = (name) => left.reduce((sum, g) => sum + g[name], 0);
    const separately = total("shownCents");
    const cheapest = left.every((g) => g.cheapestCents !== null) ? total("cheapestCents") : separately;

    // Your price: the full one, or (if you own a part) the rest with the bundle's discount.
    let yours = b.cents;
    if (partOwned && !b.wholeOnly) {
      yours = Math.round(separately * (1 - (b.percent || 0) / 100));
      contents.append(el("div", { class: "my-row" }, el("strong", {}, `Your price: about ${formatMoney(yours)}`)));
    }
    const compare = (label, cents) => contents.append(el("div", { class: "my-row" }, `${label}: ${formatMoney(cents)}. `,
      cents > yours ? el("strong", {}, `The bundle saves you ${formatMoney(cents - yours)}.`)
        : cents < yours ? el("strong", {}, `The bundle costs ${formatMoney(yours - cents)} more.`)
        : "Same price as the bundle."));
    compare("Bought separately", separately);
    if (cheapest < separately) compare("With cheaper editions", cheapest); // see Editions in that game's details
  }).catch((e) => contents.replaceChildren(el("p", { class: "hint" }, e.message)));
  return body;
}

// ---------- What you own ----------
// One hidden record in the games drawer (so it's in backups too): the Steam numbers of the games
// and DLC you own. Games in My list count as owned by themselves, unless you said otherwise.

function ownedRecord() {
  return current.items.find((i) => i.id === "owned") || { id: "owned", list: "hidden", ids: [], notOwned: [] };
}

function ownsApp(id) {
  const record = ownedRecord();
  if (record.ids.includes(id)) return true;
  return !record.notOwned.includes(id) && current.items.some((i) => i.id === id && i.list === "mine");
}

// `changes`: a Map of Steam number -> true (owned) or false.
async function saveOwned(changes) {
  const record = ownedRecord();
  const ids = new Set(record.ids);
  const notOwned = new Set(record.notOwned);
  for (const [id, owned] of changes) {
    if (owned) { ids.add(id); notOwned.delete(id); }
    else { ids.delete(id); notOwned.add(id); }
  }
  await saveItem(LIST_CONFIGS.games, { id: "owned", list: "hidden", ids: [...ids], notOwned: [...notOwned] });
}

// DLC: "Add" to what you own / "Remove" from it
function ownButton(id) {
  const owned = ownsApp(id);
  return el("button", {
    type: "button", class: "link-btn",
    onclick: async () => {
      await saveOwned(new Map([[id, !owned]]));
      refreshItems();
    }
  }, owned ? "Remove" : "Add");
}

// In the details: "Yes, with 3 DLC  Edit"
function ownedNode(item) {
  const count = (item.dlcIds || []).filter(ownsApp).length;
  return el("span", {}, ownsApp(item.id) ? "Yes" + (count ? `, with ${count} DLC` : "") : "No", " ",
    el("button", { type: "button", class: "link-btn", onclick: () => openOwnedModal(item) }, "Edit"));
}

// A line with a checkbox. Returns { node, box }.
function checkRow(text, checked) {
  const box = el("input", { type: "checkbox" });
  box.checked = checked;
  return { node: el("label", { class: "check-row" }, box, el("span", {}, text)), box };
}

// Pop-up: "Do you own this game?" and, if yes, which of its DLC.
function openOwnedModal(item) {
  let owned = ownsApp(item.id);
  let rows = []; // [{ id, box }], once the DLC list has loaded
  let asked = false;
  const dlcBox = el("div", { class: "dlc-checks" });
  function showDlc() {
    dlcBox.hidden = !owned;
    if (!owned || asked) return;
    asked = true;
    dlcBox.replaceChildren(el("p", { class: "hint" }, "Looking for DLC…"));
    loadDlc(item).then((dlc) => {
      rows = dlc.map((d) => Object.assign({ id: d.id }, checkRow(d.title, ownsApp(d.id))));
      if (!rows.length) { dlcBox.replaceChildren(); return; }
      dlcBox.replaceChildren(
        el("h3", { class: "modal-label" }, "Which DLC do you own?"),
        el("button", { type: "button", class: "link-btn", onclick: () => rows.forEach((r) => { r.box.checked = true; }) }, "Select all"),
        ...rows.map((r) => r.node));
    }).catch((e) => dlcBox.replaceChildren(el("p", { class: "hint" }, `${e.message} You can tick the DLC later.`)));
  }

  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const saveBtn = el("button", { type: "button" }, "Save");
  const modal = openModal(
    el("h2", {}, `Do you own ${item.title}?`),
    segmented([{ value: false, label: "No" }, { value: true, label: "Yes" }], owned, (value) => { owned = value; showDlc(); }),
    dlcBox,
    el("div", { class: "buttons modal-buttons" }, cancelBtn, saveBtn)
  );
  showDlc();
  cancelBtn.addEventListener("click", modal.close);
  saveBtn.addEventListener("click", async () => {
    const changes = new Map([[item.id, owned]]);
    for (const r of rows) changes.set(r.id, owned && r.box.checked);
    await saveOwned(changes);
    modal.close();
    refreshItems();
  });
}

// ---------- DLC section (opens on tap) ----------

// Words that usually mean a pass or pack containing other DLC (left out of the DLC total).
const PASS_WORDS = /\b(pass|bundle|collection|complete|upgrade|deluxe|ultimate|edition)\b/i;

const dlcCache = new Map(); // game id -> Promise of its DLC (kept while the app is open)
const openDlc = new Set();  // games whose DLC list is open

function loadDlc(item) {
  if (dlcCache.has(item.id)) return dlcCache.get(item.id);
  const promise = (async () => {
    let ids = item.dlcIds;
    if (!ids) {
      const extra = await steamJson("/details", { id: item.id });
      const d = extra[item.id] && extra[item.id].data;
      if (!d) throw new Error("Steam didn't send the DLC list.");
      ids = d.dlc || [];
    }
    const list = [];
    for (let i = 0; i < ids.length; i += 50) { // 50 per request
      const infoById = await steamItems(ids.slice(i, i + 50));
      for (const m of infoById.values()) list.push(Object.assign({ id: m.appid, title: m.name }, steamOffers(m)));
    }
    // A pass: Steam says it contains other DLC, or its name says so.
    const packIds = list.map((d) => (d.editions[0] || {}).id).filter(Boolean);
    const appsById = packIds.length ? await packageContents(packIds).catch(() => new Map()) : new Map();
    for (const d of list) {
      const apps = appsById.get((d.editions[0] || {}).id) || [];
      d.contains = apps.filter((id) => id !== d.id);
      d.isPass = d.contains.length > 0 || PASS_WORDS.test(d.title);
    }
    return list;
  })();
  dlcCache.set(item.id, promise);
  promise.catch(() => dlcCache.delete(item.id)); // failed: try again next time
  return promise;
}

function dlcSection(item) {
  const count = (item.dlcIds || []).length;
  if (!count) return [];
  const block = el("div");
  function draw() {
    const isOpen = openDlc.has(item.id);
    block.replaceChildren(el("button", {
      type: "button", class: "season-btn",
      onclick: () => {
        if (isOpen) openDlc.delete(item.id);
        else openDlc.add(item.id);
        draw();
      }
    }, `${isOpen ? "▾" : "▸"} ${count} item${count === 1 ? "" : "s"}`));
    if (isOpen) block.append(dlcDetails(item));
  }
  draw();
  return [el("div", { class: "seasons" }, el("h4", {}, "DLC"), block)];
}

function dlcDetails(item) {
  const body = el("div", { class: "season-body" }, el("span", { class: "hint" }, "Loading…"));
  loadDlc(item).then(async (dlc) => {
    const editionApps = await editionContents(item);
    body.replaceChildren();
    if (!dlc.length) { body.append(el("p", { class: "hint" }, "Steam doesn't show any DLC right now.")); return; }
    const titleOf = new Map(dlc.map((d) => [d.id, d.title]));
    const row = (d) => {
      const price = el("div", { class: "hint bundle-price" });
      if (ownsApp(d.id)) price.append(el("strong", {}, "Owned"));
      else addPrice(price, d);
      const inside = d.contains.map((id) => titleOf.get(id)).filter(Boolean);
      if (inside.length) price.append(el("div", {}, "Includes: " + inside.join(", ")));
      return el("div", { class: "bundle-game" }, el("div", {}, d.title, price), ownButton(d.id));
    };
    const singles = dlc.filter((d) => !d.isPass);
    const passes = dlc.filter((d) => d.isPass);
    if (singles.length) {
      if (passes.length) body.append(el("h5", { class: "group-label" }, `DLC (${singles.length})`));
      body.append(...singles.map(row));
    }
    if (passes.length) body.append(el("h5", { class: "group-label" }, `Passes and packs (${passes.length})`), ...passes.map(row));

    // The total of the single DLC you don't own (passes would count the same DLC twice).
    const left = singles.filter((d) => !ownsApp(d.id));
    if (left.length > 1 && left.every((d) => d.price !== null)) {
      body.append(el("div", { class: "my-row" },
        el("strong", {}, left.length < singles.length ? "All DLC you don't own: " : "All DLC separately: "),
        formatMoney(left.reduce((sum, d) => sum + Math.round(d.price * 100), 0))));
      if (passes.length) body.append(el("p", { class: "hint" }, "Passes and packs are left out of this total."));
    }
    body.append(...editionComparison(item, dlc, editionApps));
  }).catch((e) => body.replaceChildren(el("span", { class: "hint" }, e.message)));
  return body;
}

// ---------- Editions: what each contains, and whether it's worth it ----------

function editionComparison(item, dlc, appsById) {
  const editions = (item.editions || []).filter((e) => e.id);
  if (editions.length < 2) return [];
  const byId = new Map(dlc.map((d) => [d.id, d]));
  const infos = editions.map((e) => Object.assign({ e, auto: autoEditionInfo(item, appsById.get(e.id)) },
    editionInfo(item, e, appsById.get(e.id))));
  // The game without any DLC: the cheapest edition that has the game and nothing else.
  const plain = infos.filter((x) => x.hasGame && !x.dlc.length).map((x) => x.e).sort((a, b) => a.cents - b.cents)[0];
  const parts = [];
  for (const x of infos) {
    const inside = x.dlc.map((id) => byId.get(id)).filter(Boolean);
    if (!inside.length) continue; // just the game, or nothing known
    const names = inside.length === dlc.length ? "all of this DLC" : inside.map((d) => d.title).join(", ");
    parts.push(el("div", { class: "my-row" }, el("strong", {}, x.e.title),
      x.hasGame ? `: the game + ${names}.` : `: DLC only, no game (${names}).`));
    if (!inside.every((d) => d.price !== null) || (x.hasGame && !plain)) continue;
    const separately = (x.hasGame ? plain.cents : 0) + inside.reduce((sum, d) => sum + Math.round(d.price * 100), 0);
    const difference = separately - x.e.cents;
    parts.push(el("div", { class: "my-row" },
      `${x.hasGame ? `${plain.title} with this DLC` : "This DLC"} separately: ${formatMoney(separately)}. ${x.e.title}: ${formatMoney(x.e.cents)}. `,
      el("strong", {}, difference > 0 ? `The edition saves you ${formatMoney(difference)}.`
        : difference < 0 ? `The edition costs ${formatMoney(-difference)} more.` : "Same price.")));
  }
  parts.push(el("button", { type: "button", class: "link-btn", onclick: () => openEditionsModal(item, dlc, infos) },
    "Set what each edition includes"));
  return parts;
}

// Your own ticks are saved only where they differ from what Steam says.
function openEditionsModal(item, dlc, infos) {
  const blocks = infos.map((x) => {
    const game = checkRow("Includes the base game", x.hasGame);
    const rows = dlc.map((d) => Object.assign({ id: d.id }, checkRow(d.title, x.dlc.includes(d.id))));
    const list = el("div", {}, game.node,
      el("button", { type: "button", class: "link-btn", onclick: () => rows.forEach((r) => { r.box.checked = true; }) }, "Select all DLC"),
      ...rows.map((r) => r.node));
    list.hidden = true;
    const label = x.e.title + (x.known ? "" : " · not filled in");
    const header = el("button", { type: "button", class: "season-btn" }, "▸ " + label);
    header.addEventListener("click", () => {
      list.hidden = !list.hidden;
      header.textContent = (list.hidden ? "▸ " : "▾ ") + label;
    });
    return { x, game, rows, node: el("div", {}, header, list) };
  });
  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const saveBtn = el("button", { type: "button" }, "Save");
  const modal = openModal(
    el("h2", {}, "What each edition includes"),
    el("p", { class: "hint" }, "Filled in from Steam where it says. For the rest, check the game's Steam page. Don't tick a pass together with the DLC inside it."),
    ...blocks.map((b) => b.node),
    el("div", { class: "buttons modal-buttons" }, cancelBtn, saveBtn)
  );
  cancelBtn.addEventListener("click", modal.close);
  saveBtn.addEventListener("click", async () => {
    const editionDlc = {};
    for (const b of blocks) {
      const ids = b.rows.filter((r) => r.box.checked).map((r) => r.id);
      const same = b.game.box.checked === b.x.auto.hasGame &&
        ids.length === b.x.auto.dlc.filter((id) => dlc.some((d) => d.id === id)).length &&
        ids.every((id) => b.x.auto.dlc.includes(id));
      if (!same) editionDlc[b.x.e.id] = { game: b.game.box.checked, dlc: ids };
    }
    item.editionDlc = editionDlc;
    await saveItem(LIST_CONFIGS.games, item);
    modal.close();
    refreshItems();
  });
}

// ---------- IsThereAnyDeal: discount history and Steam keys (Play later only) ----------

const ITAD_STEAM_SHOP = 61;
// Official shops only (their keys come from the publishers); resale sites are never shown.
const OFFICIAL_SHOPS = ["humble", "fanatical", "greenmangaming", "gamesplanet", "gamersgate", "wingamestore",
  "macgamestore", "gamebillet", "indiegala", "dlgamer", "nuuvem", "2game", "joybuggy", "allyouplay"];

function isOfficialShop(name) {
  const plain = (name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return OFFICIAL_SHOPS.some((shop) => plain.startsWith(shop));
}

function isSafeLink(url) {
  return /^https:\/\//.test(url || "");
}

const itadCache = new Map(); // Steam id -> Promise (kept while the app is open)

function loadItad(id) {
  if (itadCache.has(id)) return itadCache.get(id);
  const promise = steamJson("/itad", { id }, { "X-Itad-Key": (loadApiKeys().itad || "").trim() });
  itadCache.set(id, promise);
  promise.then((data) => { if (data.problems && data.problems.length) itadCache.delete(id); }, () => itadCache.delete(id));
  return promise;
}

function itadSection(item) {
  if (item.list !== "later" || ownsApp(item.id) || !loadApiKeys().itad || !steamHelperAddress()) return [];
  const box = el("div", { class: "seasons" }, el("span", { class: "hint" }, "Loading price history…"));
  loadItad(item.id).then((data) => {
    if (!data.found) { box.remove(); return; }
    const parts = [...historyPart(data.history), ...keysPart(data.prices, item), ...keyBundlesPart(data.bundles, data.gid)];
    const [cc, countryName] = steamCountry();
    if (parts.length && data.country && data.country !== cc) {
      parts.push(el("p", { class: "hint" }, `IsThereAnyDeal doesn't cover ${countryName}, so these prices are for the United States.`));
    }
    for (const problem of data.problems || []) parts.push(el("p", { class: "hint" }, problem));
    if (!parts.length) { box.remove(); return; }
    parts.push(el("a", { class: "source-link", href: `https://isthereanydeal.com/game/id:${data.gid}/`, target: "_blank", rel: "noopener" }, "Source: IsThereAnyDeal"));
    box.replaceChildren(...parts);
  }).catch((e) => box.replaceChildren(el("span", { class: "hint" }, e.message)));
  return [box];
}

// The lowest price ever on Steam, and the sales of the last 2 years.
function historyPart(history) {
  const steps = (Array.isArray(history) ? history : [])
    .filter((h) => h.shop && h.shop.id === ITAD_STEAM_SHOP)
    .map((h) => ({
      time: Date.parse(h.timestamp),
      price: h.deal && h.deal.price ? h.deal.price.amount : null,
      currency: h.deal && h.deal.price ? h.deal.price.currency : "",
      cut: (h.deal && h.deal.cut) || 0
    }))
    .sort((a, b) => a.time - b.time);
  const priced = steps.filter((s) => s.price !== null);
  if (!priced.length) return [];

  // The most recent time it had its lowest price.
  const lowest = priced.reduce((best, s) => (s.price <= best.price ? s : best));

  // Each sale: from the moment a discount appears until it's gone; remember its biggest discount.
  const twoYearsAgo = Date.now() - 2 * 365 * 24 * 60 * 60 * 1000;
  const sales = [];
  let sale = null;
  for (const s of steps) {
    if (s.cut > 0) {
      if (!sale) { sale = { time: s.time, cut: s.cut }; sales.push(sale); }
      sale.cut = Math.max(sale.cut, s.cut);
    } else sale = null;
  }
  const recent = sales.filter((s) => s.time >= twoYearsAgo);
  const cuts = recent.map((s) => s.cut);
  const low = Math.min(...cuts), high = Math.max(...cuts);
  const salesText = recent.length
    ? `${recent.length} in the last 2 years, ` + (low === high ? `−${low}%` : `from −${low}% to −${high}%`)
    : "none in the last 2 years";
  return [
    el("h4", {}, "Discount history"),
    el("div", { class: "my-row" }, el("strong", {}, "Lowest on Steam: "),
      `${lowest.price === 0 ? "Free" : formatMoney(Math.round(lowest.price * 100), lowest.currency)}${lowest.cut > 0 ? ` (−${lowest.cut}%)` : ""}, ${shortDate(dayOf(lowest.time))}`),
    el("div", { class: "my-row" }, el("strong", {}, "Past sales: "), salesText)
  ];
}

// Up to 3 official shops that sell a Steam key (cheaper than Steam, when the prices can be compared).
function keysPart(prices, item) {
  const game = Array.isArray(prices) ? prices[0] : null;
  const sameMoney = (d) => item.price !== null && d.price.currency === steamCountry()[2];
  const deals = ((game && game.deals) || [])
    .filter((d) => d.shop && d.price && isOfficialShop(d.shop.name) && isSafeLink(d.url))
    .filter((d) => (d.drm || []).some((x) => x.name === "Steam"))
    .filter((d) => !sameMoney(d) || d.price.amount < item.price)
    .sort((a, b) => a.price.amount - b.price.amount)
    .slice(0, 3);
  if (!deals.length) return [];
  return [
    el("h4", {}, sameMoney(deals[0]) ? "Cheaper Steam keys" : "Steam keys"),
    ...deals.map((d) => el("div", { class: "my-row" },
      el("a", { href: d.url, target: "_blank", rel: "noopener" }, d.shop.name),
      ` · ${formatMoney(Math.round(d.price.amount * 100), d.price.currency)}` + (d.cut > 0 ? ` · −${d.cut}%` : "") +
        (d.voucher ? ` · with code ${d.voucher}` : ""))),
    el("p", { class: "hint" }, "Check that the key works in your country.")
  ];
}

// Bundles at other official shops that include this game.
function keyBundlesPart(bundles, gid) {
  const running = (Array.isArray(bundles) ? bundles : [])
    .filter((b) => b.page && isOfficialShop(b.page.name) && isSafeLink(b.url))
    .filter((b) => !b.expiry || Date.parse(b.expiry) > Date.now());
  if (!running.length) return [];
  return [
    el("h4", {}, "Bundles in other shops"),
    ...running.map((b) => {
      // The cheapest tier that has this game.
      const tiers = (b.tiers || [])
        .filter((t) => t.price && (t.games || []).some((g) => g.id === gid))
        .sort((x, y) => x.price.amount - y.price.amount);
      const info = [b.page.name, tiers.length && `from ${formatMoney(Math.round(tiers[0].price.amount * 100), tiers[0].price.currency)}`,
        b.expiry && `until ${formatDate(dayOf(Date.parse(b.expiry)))}`].filter(Boolean);
      return el("div", { class: "my-row" },
        el("a", { href: b.url, target: "_blank", rel: "noopener" }, b.title), " · " + info.join(" · "));
    }),
    el("p", { class: "hint" }, "Check that it gives a Steam key for your country.")
  ];
}
// ---------- The rating pop-up's part for games: My status ----------

function gameModalExtras(item, mode, { dates }) {
  let status = item.myStatus || "Ongoing";
  // Achievements you've earned (only if the game has any).
  const total = item.achievements || 0;
  const achievementsInput = total
    ? el("input", { type: "number", min: "0", max: String(total), value: Math.min(item.myAchievements || 0, total) })
    : null;
  return {
    nodes: [
      el("h3", { class: "modal-label" }, "My status"),
      segmented(MY_STATUSES.map((s) => ({ value: s, label: s })), status, (value) => { status = value; }),
      total ? el("h3", { class: "modal-label" }, "Achievements earned") : null,
      total ? el("div", { class: "progress-row" }, achievementsInput, ` of ${total}`) : null
    ].filter(Boolean),
    validate() {
      const [first, last] = dates;
      const bothOn = first.on.checked && last.on.checked && first.input.value && last.input.value;
      if (bothOn && last.input.value < first.input.value) return "\"Last played\" can't be before \"First played\".";
      if (achievementsInput) {
        const earned = parseInt(achievementsInput.value, 10);
        if (!Number.isInteger(earned) || earned < 0 || earned > total) return `Achievements must be a number from 0 to ${total}.`;
      }
      return null;
    },
    apply(item) {
      item.myStatus = status;
      if (achievementsInput) item.myAchievements = parseInt(achievementsInput.value, 10);
      // Moved to My list: counts as owned, even if you said "No" while it was in Play later.
      if (mode === "done" && !ownsApp(item.id)) saveOwned(new Map([[item.id, true]]));
    }
  };
}

// For the Offers filter: On sale, In a bundle, Free, Owned / Not owned.
function offerValues(item) {
  const owned = ownsApp(item.id);
  return [
    item.discount > 0 && !owned && "On sale",
    (item.bundles || []).length && "In a bundle",
    item.isFree && "Free",
    owned ? "Owned" : "Not owned"
  ].filter(Boolean);
}

// ---------- The Games list ----------

LIST_CONFIGS.games = {
  store: "games",            // the IndexedDB drawer
  singular: "game",
  plural: "games",
  laterLabel: "Play later",
  doneAction: "Played",      // swipe button on Play later

  // Both tabs open sorted by "Last updated".
  defaultSort: {
    later: { key: "updatedAt", dir: "desc" },
    mine: { key: "updatedAt", dir: "desc" }
  },

  needsKey: () => (steamHelperAddress() ? null : "Add your Steam helper address in ☰ → Settings first."),

  // Search by name: the choices shown in the "+ Add" pop-up (DLC and soundtracks are left out).
  async search(query) {
    const found = await steamJson("/search", { q: query });
    const ids = (found.items || []).filter((r) => r.type === "app").map((r) => r.id);
    if (!ids.length) return [];
    const infoById = await steamItems(ids);
    return ids.map((id) => infoById.get(id))
      .filter((m) => m && STEAM_GAME_TYPES.includes(m.type || 0))
      .map((m) => ({
        id: m.appid,
        title: m.name,
        year: yearOf(steamReleaseDate(m)),
        subtitle: priceLabel(steamOffers(m)),
        overview: (m.basic_info && m.basic_info.short_description) || "",
        thumb: steamPicture(m)
      }));
  },

  // Everything we save about one game.
  async fetchDetails(id) {
    const [infoById, extra] = await Promise.all([
      steamItems([id]),
      steamJson("/details", { id }).catch(() => null) // genres and Metacritic: fine without them
    ]);
    const m = infoById.get(id);
    if (!m) throw new Error("Steam has no page for this game any more.");

    const basic = m.basic_info || {};
    const names = (list) => (list || []).map((x) => x.name);
    const platforms = m.platforms || {};
    const reviews = m.reviews && m.reviews.summary_filtered;
    const releaseDate = steamReleaseDate(m);
    const details = Object.assign({
      title: m.name,
      releaseDate,
      year: yearOf(releaseDate),
      comingText: releaseDate ? "" : (m.release && m.release.custom_release_date_message) || "Not announced",
      developers: names(basic.developers),
      publishers: names(basic.publishers),
      platforms: [platforms.windows && "Windows", platforms.mac && "macOS", platforms.steamos_linux && "Linux"].filter(Boolean),
      reviewPercent: (reviews && reviews.percent_positive) || null,
      reviewLabel: (reviews && reviews.review_score_label) || "",
      synopsis: basic.short_description || "",
      poster: steamPicture(m)
    }, steamOffers(m));

    // If Steam didn't send these this time, whatever was saved before stays.
    const d = extra && extra[id] && extra[id].data;
    if (d) {
      details.dlcIds = d.dlc || [];
      details.achievements = (d.achievements && d.achievements.total) || 0;
      details.genres = (d.genres || []).map((g) => g.description).filter((g) => g !== "Free To Play");
      details.metacritic = (d.metacritic && d.metacritic.score) || null;
      details.ageRating = Number(d.required_age) > 0 ? `${d.required_age}+` : "";
      if (!releaseDate && d.release_date && d.release_date.date) details.comingText = d.release_date.date;
    }
    return details;
  },

  // Daily update: prices and bundles, 25 games per request.
  async fetchMany(ids) {
    const infoById = await steamItems(ids);
    if (!infoById.size) return infoById; // no game info at all: keep what was saved
    return new Map(ids.map((id) => [id, infoById.has(id) ? steamOffers(infoById.get(id)) : NO_OFFERS]));
  },
  needsRefresh: (item) => item.list === "later",

  // Newer info from Steam. In Play later, a new sale, a bigger discount or a new bundle is an
  // event: it moves the game to the top of "Last updated" once, until something newer happens.
  mergeFresh(item, fresh) {
    const oldDiscount = item.discount || 0;
    const oldBundles = new Set((item.bundles || []).map((b) => b.url));
    Object.assign(item, fresh);
    if (item.list === "later" &&
        (((item.discount || 0) > oldDiscount && !ownsApp(item.id)) || (item.bundles || []).some((b) => !oldBundles.has(b.url)))) {
      item.offerChangedAt = Date.now();
    }
  },
  sortValue(item, key) {
    if (key !== "updatedAt") return item[key];
    const value = item.updatedAt || item.listedAt || 0;
    return item.list === "later" ? Math.max(value, item.offerChangedAt || 0) : value;
  },

  posterUrl: (url) => url, // the full picture address is saved

  // Added straight to My list: Ongoing.
  initMine(item) { item.myStatus = "Ongoing"; },

  // Added to Play later: ask whether you own it.
  afterAddLater: (item) => openOwnedModal(item),

  // "−50%" while on sale, "Bundle" while it's in a bundle (Play later only).
  rowTags: (item) => (item.list !== "later" ? [] : [
    item.discount > 0 && !ownsApp(item.id) && { text: `−${item.discount}%`, className: "tag-new" },
    (item.bundles || []).length && { text: "Bundle" }
  ].filter(Boolean)),
  rowRight: (item) => (item.list === "later" ? gamePriceNode(item) : null),

  modalExtras: gameModalExtras,

  // Played: "First played" is on (today). Added straight to My list: both off.
  // Edit: on only if a date was saved.
  dateFields: [
    { key: "firstPlayed", label: "First played",
      defaultOn: (mode, item) => (mode === "done" ? true : mode === "new" ? false : !!item.firstPlayed) },
    { key: "lastPlayed", label: "Last played",
      defaultOn: (mode, item) => (mode === "edit" ? !!item.lastPlayed : false) }
  ],

  // The opened details, in this order. Lists longer than 2 fold into "+N more".
  detailRows: (item) => [
    ["Owned", ownedNode(item)],
    ["Price", priceDetails(item)],
    ["Editions", editionsNode(item)],
    ["Released", item.releaseDate ? formatDate(item.releaseDate) : item.comingText],
    ["Developers", item.developers],
    ["Publishers", item.publishers],
    ["Platforms", item.platforms],
    ["Genres", item.genres],
    ["Steam reviews", item.reviewPercent ? `${item.reviewPercent}% positive` + (item.reviewLabel ? ` (${item.reviewLabel})` : "") : ""],
    ["Metacritic", item.metacritic ? `${item.metacritic} / 100` : ""],
    ["Achievements", item.list === "later" && item.achievements ? String(item.achievements) : ""], // My list: in your own part
    ["Age rating", item.ageRating]
  ],

  // Your own part of the details (My list only), with the +1 and "Played today" buttons.
  myRows(item, ctx) {
    const total = item.achievements || 0;
    const earned = Math.min(item.myAchievements || 0, total);
    const plusOne = el("button", {
      type: "button", class: "plus-one", disabled: earned >= total,
      onclick: async () => {
        item.myAchievements = Math.min((item.myAchievements || 0) + 1, total);
        await ctx.save();
      }
    }, "+1");
    const playedToday = item.myStatus === "Ongoing" ? el("button", {
      type: "button", class: "plus-one", disabled: item.lastPlayed === todayString(),
      onclick: async () => {
        item.lastPlayed = todayString();
        await ctx.save();
      }
    }, "Played today") : null;
    return [
      ["My status", item.myStatus],
      ["Achievements", total ? el("span", {}, `${earned}/${total} `, plusOne) : ""],
      ["My rating", `★ ${formatRating(item.myRating || 0)} / 10`],
      ["Review", item.review, "justify"],
      ["First played", item.firstPlayed ? formatDate(item.firstPlayed) : "—"],
      ["Last played", el("span", {}, item.lastPlayed ? formatDate(item.lastPlayed) : "—", playedToday ? " " : null, playedToday)]
    ];
  },

  detailExtras: (item) => [...itadSection(item), ...dlcSection(item), ...bundlesSection(item)],

  links: (item) => [["Open on Steam", `${STEAM_STORE}app/${item.id}/`]],

  sorts: [
    { key: "updatedAt", label: "Last updated" },
    { key: "listedAt", label: "Date added" },
    { key: "title", label: "Title" },
    { key: "year", label: "Year" },
    { key: "myRating", label: "My rating" },
    { key: "price", label: "Price" },
    { key: "discount", label: "Discount" },
    { key: "reviewPercent", label: "Steam reviews" }
  ],

  filters: [
    { key: "offerFilter", label: "Offers", values: offerValues },
    { key: "developers", label: "Developers" },
    { key: "publishers", label: "Publishers" },
    { key: "platforms", label: "Platforms" },
    { key: "genres", label: "Genres" },
    { key: "myStatus", label: "My status" }
  ]
};
