// anime.js: what is special about the Anime list (data from AniList, no key needed).
// Everything else (rows, swipe, rating pop-up, sort, filter) is in lists.js.
//
// AniList keeps every season, film and OVA as a SEPARATE entry, so here:
//   - one row = one entry; progress counts episodes (no seasons)
//   - films and 1-episode entries behave like Films (Watched, "Watched on", no progress)
//   - the details show the whole Franchise (found by following AniList's links) and a Total rating

const ANILIST_URL = "https://graphql.anilist.co";
const ANIME_OVER = ["Finished", "Cancelled"]; // airing statuses that won't continue

// AniList's codes -> plain words (we save the plain words, so filters read nicely).
const ANIME_FORMATS = { TV: "TV", TV_SHORT: "TV short", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };
const ANIME_STATUSES = { FINISHED: "Finished", RELEASING: "Releasing", NOT_YET_RELEASED: "Not yet released", CANCELLED: "Cancelled", HIATUS: "Hiatus" };
// Links followed to build the franchise. (Summaries/recaps are left out on purpose.)
const RELATION_LABELS = {
  PREQUEL: "Prequel", SEQUEL: "Sequel", PARENT: "Parent story", SIDE_STORY: "Side story",
  SPIN_OFF: "Spin-off", ALTERNATIVE: "Alternative"
};
const FRANCHISE_RELATIONS = Object.keys(RELATION_LABELS);
const FRANCHISE_LIMIT = 60; // load at most this many (the nearest ones), for giant franchises
const FRANCHISE_PAGE = 20;  // show this many at a time

// "LIGHT_NOVEL" -> "Light novel"
function codeToWords(code) {
  if (!code) return "";
  const words = code.toLowerCase().replace(/_/g, " ");
  return words[0].toUpperCase() + words.slice(1);
}

// AniList descriptions contain bits of HTML (<br>, <i>): keep only the text.
function cleanDescription(html) {
  if (!html) return "";
  const withBreaks = html.replace(/<br\s*\/?>/gi, "\n");
  return (new DOMParser().parseFromString(withBreaks, "text/html").body.textContent || "")
    .replace(/\n{3,}/g, "\n\n").trim();
}

// { year: 2023, month: 10, day: 7 } -> "2023-10-07" (or shorter if parts are unknown)
function fuzzyDate(d) {
  if (!d || !d.year) return "";
  return d.year + (d.month ? "-" + String(d.month).padStart(2, "0") + (d.day ? "-" + String(d.day).padStart(2, "0") : "") : "");
}

// "Oct 2023", or "2023" if only the year is known
function shortDate(s) {
  if (!s) return "";
  if (s.length === 4) return s;
  const [y, m] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

// Directors from AniList's staff list ("Director", "Chief Director", "Series Director", "Director (eps 1-12)").
function directorsFrom(staff) {
  const edges = (staff && staff.edges) || [];
  return [...new Set(edges
    .filter((e) => /^(Chief |Series )?Director( \(.*\))?$/.test(e.role || ""))
    .map((e) => e.node && e.node.name && e.node.name.full)
    .filter(Boolean))];
}

// The English title, or the Japanese one in Latin letters if there's no English one.
function titleOf(t) {
  return (t && (t.english || t.romaji)) || "Untitled";
}

// Ask AniList (it uses "GraphQL": we send a question listing exactly the fields we want).
async function anilist(query, variables) {
  let response;
  try {
    response = await fetch(ANILIST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables })
    });
  } catch (e) {
    throw new Error("Couldn't reach AniList. Check your internet.");
  }
  if (response.status === 429) throw new Error("AniList is busy (too many requests). Wait a minute and try again.");
  let data = null;
  try { data = await response.json(); } catch (e) {}
  if (!response.ok || !data || data.errors) {
    const detail = data && data.errors && data.errors[0] && data.errors[0].message;
    throw new Error("AniList problem" + (detail ? `: ${detail}` : ` (error ${response.status})`) + ". Try again later.");
  }
  return data.data;
}

// ---------- What we ask AniList for ----------

// The parts that change over time (also used by the daily update, 25 entries per request).
const CHANGING_FIELDS = `
  id status episodes
  nextAiringEpisode { episode airingAt }
  endDate { year month day }
  relations { edges { relationType node { id type } } }`;

const SEARCH_QUERY = `query ($search: String) {
  Page(perPage: 20) {
    media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
      id title { english romaji } format seasonYear startDate { year } episodes
      description(asHtml: false) coverImage { medium }
    }
  }
}`;

const DETAILS_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    ${CHANGING_FIELDS}
    idMal siteUrl title { english romaji } format season seasonYear
    startDate { year month day } duration source genres
    studios(isMain: true) { nodes { name } }
    staff(perPage: 25, sort: RELEVANCE) { edges { role node { name { full } } } }
    description(asHtml: false) coverImage { large }
  }
}`;

const MANY_QUERY = `query ($ids: [Int]) {
  Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${CHANGING_FIELDS} } }
}`;

// Franchise: a short card for each entry, plus its links (to keep following the chain).
const FRANCHISE_QUERY = `query ($ids: [Int]) {
  Page(perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id title { english romaji } format status seasonYear startDate { year } episodes duration
      relations { edges { relationType node { id type } } }
    }
  }
}`;

// Opening one franchise entry: studio, director, synopsis.
const RELATED_INFO_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    studios(isMain: true) { nodes { name } }
    staff(perPage: 25, sort: RELEVANCE) { edges { role node { name { full } } } }
    description(asHtml: false)
  }
}`;

// The changing parts in our own shape.
function changingFrom(m) {
  const status = ANIME_STATUSES[m.status] || codeToWords(m.status);
  const next = m.nextAiringEpisode;
  // How many episodes have aired so far (null = unknown).
  let aired;
  if (next) aired = next.episode - 1;
  else if (m.status === "NOT_YET_RELEASED") aired = 0;
  else aired = m.episodes || null;
  return {
    showStatus: status,
    episodes: m.episodes || null,
    airedCount: aired,
    nextEpisode: next ? { episode: next.episode, date: dayOf(next.airingAt * 1000) } : null,
    endDate: fuzzyDate(m.endDate),
    relations: ((m.relations && m.relations.edges) || [])
      .filter((e) => e.node && e.node.type === "ANIME" && FRANCHISE_RELATIONS.includes(e.relationType))
      .map((e) => ({ id: e.node.id, relation: e.relationType }))
  };
}

// ---------- Film-like or series-like ----------

// Films and 1-episode entries behave like Films.
function isFilmLike(x) {
  return x.format === "Movie" || x.episodes === 1;
}

// ---------- Episodes and progress (series-like entries) ----------
// Progress = number of the last episode watched (0 = not started).

function animeProgress(item) {
  return item.progress || 0;
}

// The highest episode you can be at: what has aired (or the total, if aired is unknown).
function maxEpisode(item) {
  if (item.airedCount !== null && item.airedCount !== undefined) return item.airedCount;
  return item.episodes || null;
}

function animeProgressText(item) {
  const p = animeProgress(item);
  if (p === 0) return "Not started";
  return `Episode ${p}` + (item.episodes ? ` of ${item.episodes}` : "");
}

function animeProgressProblem(item, episode) {
  if (!Number.isInteger(episode) || episode < 0) return "Please enter the episode number (0 = not started).";
  const max = maxEpisode(item);
  if (max !== null && episode > max) {
    return item.airedCount !== null && item.airedCount !== undefined && item.airedCount !== item.episodes
      ? `Only ${max} episode${max === 1 ? " has" : "s have"} aired so far.`
      : `It has only ${max} episode${max === 1 ? "" : "s"}.`;
  }
  return null;
}

// Caught up: watched everything that has aired.
function caughtUp(item) {
  const max = maxEpisode(item);
  return max !== null && animeProgress(item) >= max;
}

// ---------- Tags (they disappear once you open the details) ----------

function animeHasNew(item) {
  return item.list === "mine" && !isFilmLike(item) &&
         (item.myStatus === "Ongoing" || item.myStatus === "Finished") &&
         (item.airedCount || 0) > animeProgress(item) &&
         (item.airedChangedAt || 0) > Math.max(item.updatedAt || 0, item.seenAt || 0);
}

function animeHasOver(item) {
  return item.list === "mine" && item.myStatus !== "Abandoned" &&
         ANIME_OVER.includes(item.showStatus) &&
         (item.statusChangedAt || 0) > (item.seenAt || 0);
}

function animeHasSequel(item) {
  return item.list === "mine" && (item.sequelAddedAt || 0) > (item.seenAt || 0);
}

// ---------- Franchise section ----------

const franchiseCache = new Map();   // entry id -> Promise of the franchise list (kept while the app is open)
const relatedInfoCache = new Map(); // entry id -> Promise of { studios, directors, synopsis }
const openRelatedBy = new Map();    // entry id -> which franchise entry is open
const franchiseWindowBy = new Map(); // entry id -> first position of the window shown (0, 20, 40)

// Follow AniList's links (prequel, sequel, side story, …) step by step, 25 entries per request.
function loadFranchise(item) {
  if (franchiseCache.has(item.id)) return franchiseCache.get(item.id);
  const promise = (async () => {
    const nodes = new Map();
    nodes.set(item.id, {
      id: item.id, title: item.title, format: item.format, showStatus: item.showStatus,
      year: item.year, episodes: item.episodes, duration: item.duration
    });
    const seen = new Set([item.id]);
    let queue = [];
    for (const r of item.relations || []) {
      if (FRANCHISE_RELATIONS.includes(r.relation) && !seen.has(r.id)) { seen.add(r.id); queue.push(r.id); }
    }
    let cut = false;
    while (queue.length) {
      if (nodes.size >= FRANCHISE_LIMIT) { cut = true; break; }
      const batch = queue.slice(0, 25);
      queue = queue.slice(25);
      const data = await anilist(FRANCHISE_QUERY, { ids: batch });
      for (const m of data.Page.media) {
        nodes.set(m.id, {
          id: m.id, title: titleOf(m.title),
          format: ANIME_FORMATS[m.format] || codeToWords(m.format),
          showStatus: ANIME_STATUSES[m.status] || codeToWords(m.status),
          year: m.seasonYear || (m.startDate && m.startDate.year) || null,
          episodes: m.episodes || null, duration: m.duration || null
        });
        for (const e of (m.relations && m.relations.edges) || []) {
          const id = e.node && e.node.id;
          if (e.node && e.node.type === "ANIME" && FRANCHISE_RELATIONS.includes(e.relationType) && !seen.has(id)) {
            seen.add(id);
            queue.push(id);
          }
        }
      }
    }
    // Entries were found nearest-first, so if a request brought more than the limit,
    // keep the nearest ones. `cut` = the franchise is bigger than what we loaded.
    const found = [...nodes.values()];
    if (found.length > FRANCHISE_LIMIT) cut = true;
    // In order of release (unknown years at the end).
    const list = found.slice(0, FRANCHISE_LIMIT)
      .sort((a, b) => (a.year || 9999) - (b.year || 9999) || a.id - b.id);
    return { list, cut };
  })();
  franchiseCache.set(item.id, promise);
  promise.catch(() => franchiseCache.delete(item.id)); // failed: try again next time
  return promise;
}

function loadRelatedInfo(id) {
  if (relatedInfoCache.has(id)) return relatedInfoCache.get(id);
  const promise = anilist(RELATED_INFO_QUERY, { id }).then((data) => ({
    studios: ((data.Media.studios && data.Media.studios.nodes) || []).map((s) => s.name),
    directors: directorsFrom(data.Media.staff),
    synopsis: cleanDescription(data.Media.description)
  }));
  relatedInfoCache.set(id, promise);
  promise.catch(() => relatedInfoCache.delete(id));
  return promise;
}

// The "Franchise" part of the details (only if the entry has related entries).
function franchiseSection(item) {
  if (!(item.relations || []).some((r) => FRANCHISE_RELATIONS.includes(r.relation))) return [];
  const body = el("div", {}, el("span", { class: "hint" }, "Loading…"));
  const section = el("div", { class: "seasons franchise" }, el("h4", {}, "Franchise"), body);
  loadFranchise(item)
    .then((franchise) => drawFranchise(item, franchise, body))
    .catch((e) => body.replaceChildren(el("span", { class: "hint" }, e.message)));
  return [section];
}

function drawFranchise(item, franchise, body) {
  const direct = new Map((item.relations || []).map((r) => [r.id, r.relation]));
  const saved = new Map(current.items.map((i) => [i.id, i]));
  const openId = openRelatedBy.get(item.id);
  const box = el("div");
  const list = franchise.list;

  // Show 20 at a time. At first: the window that contains the entry you're viewing
  // (the 13th -> 1–20, the 26th -> 21–40). ‹ Previous / Next › move between windows.
  if (!franchiseWindowBy.has(item.id)) {
    const position = Math.max(0, list.findIndex((n) => n.id === item.id));
    franchiseWindowBy.set(item.id, Math.floor(position / FRANCHISE_PAGE) * FRANCHISE_PAGE);
  }
  const start = franchiseWindowBy.get(item.id);
  const end = Math.min(start + FRANCHISE_PAGE, list.length);
  if (list.length > FRANCHISE_PAGE || franchise.cut) {
    const move = (newStart) => {
      franchiseWindowBy.set(item.id, newStart);
      drawFranchise(item, franchise, body);
    };
    box.append(el("div", { class: "franchise-nav" },
      el("button", { type: "button", class: "link-btn", disabled: start === 0, onclick: () => move(start - FRANCHISE_PAGE) }, "‹ Previous"),
      el("span", { class: "hint" }, `Showing ${start + 1}–${end} of ` +
        (franchise.cut ? `the ${list.length} nearest entries` : list.length)),
      el("button", { type: "button", class: "link-btn", disabled: end >= list.length, onclick: () => move(start + FRANCHISE_PAGE) }, "Next ›")));
  }

  for (const node of list.slice(start, end)) {
    const isThis = node.id === item.id;
    const mineEntry = saved.get(node.id);
    // Direct neighbors show their link (Prequel, Sequel…); others show their format.
    const label = isThis ? "This" : RELATION_LABELS[direct.get(node.id)] || node.format || "Related";
    const right = mineEntry && mineEntry.list === "mine" ? `★ ${formatRating(mineEntry.myRating || 0)}` : "";
    const isOpen = !isThis && openId === node.id;
    const header = el("button", { type: "button", class: "season-btn related-btn" + (isThis ? " this" : "") },
      el("span", {}, (isThis ? "" : isOpen ? "▾ " : "▸ ") + `${label} · ${node.title}` + (node.year ? ` · ${node.year}` : "")),
      right ? el("span", { class: "related-right" }, right) : null);
    if (!isThis) {
      header.addEventListener("click", () => {
        openRelatedBy.set(item.id, isOpen ? null : node.id); // only one open at a time
        drawFranchise(item, franchise, body);
      });
    }
    box.append(header);
    if (isOpen) box.append(relatedDetails(node, mineEntry));
  }

  // Total rating: the average of the rated entries of the WHOLE franchise in My list (this one included).
  // If the franchise is bigger than what we loaded, a total would cover a different slice
  // on every entry and mean nothing, so none is shown.
  if (list.length >= 2) {
    let value;
    if (franchise.cut) {
      value = "— (franchise too large)";
    } else {
      const ids = new Set(list.map((n) => n.id));
      const ratings = current.items
        .filter((i) => ids.has(i.id) && i.list === "mine" && i.myRating > 0)
        .map((i) => i.myRating);
      value = ratings.length
        ? `★ ${formatRating(Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10)} / 10 (${ratings.length} rated)`
        : "—";
    }
    box.append(el("div", { class: "my-row total-rating" }, el("strong", {}, "Total rating: "), value));
  }
  body.replaceChildren(box);
}

// One opened franchise entry: status, episodes (or length), studio, director, synopsis, my review, Add.
function relatedDetails(node, mineEntry) {
  const body = el("div", { class: "season-body" });
  const dl = el("dl");
  const add = (label, value) => {
    if (!value || (Array.isArray(value) && !value.length)) return;
    dl.append(el("dt", {}, label), el("dd", {}, Array.isArray(value) ? collapsibleList(value) : value));
  };
  add("Status", node.showStatus);
  if (isFilmLike(node)) add("Length", formatRuntime(node.duration));
  else add("Episodes", node.episodes ? String(node.episodes) : "");
  body.append(dl);

  const more = el("div", {}, el("span", { class: "hint" }, "Loading…"));
  body.append(more);
  loadRelatedInfo(node.id).then((info) => {
    more.replaceChildren();
    add("Studio", info.studios);
    add("Director", info.directors);
    if (info.synopsis) more.append(el("p", { class: "synopsis" }, info.synopsis));
  }).catch((e) => more.replaceChildren(el("span", { class: "hint" }, e.message)));

  if (mineEntry && mineEntry.review) {
    body.append(el("div", { class: "my-row justify" }, el("strong", {}, "My review: "), mineEntry.review));
  }
  body.append(mineEntry
    ? el("p", { class: "hint" }, mineEntry.list === "mine" ? "In My list" : "In Watch later")
    : el("button", { type: "button", class: "related-add", onclick: () => openQuickAddModal(LIST_CONFIGS.anime, node.id, node.title) }, "+ Add"));
  return body;
}

// ---------- The rating pop-up's parts for series-like anime ----------

function animeModalExtras(item, mode, { dates }) {
  // Films and 1-episode entries: nothing extra (they count as Finished once in My list).
  if (isFilmLike(item)) return { apply: (i) => { i.myStatus = "Finished"; } };

  let status = mode === "done" ? "Ongoing" : item.myStatus || "Finished";
  const episodeInput = el("input", { type: "number", min: "0", value: animeProgress(item) });

  const endDate = dates.find((d) => d.field.key === "finishedDate");
  function showEndDateLabel() {
    endDate.labelText.textContent = " " + (status === "Abandoned" ? "Abandoned on" : "Finished on");
  }
  const statusSwitch = segmented(
    MY_STATUSES.map((s) => ({ value: s, label: s })),
    status,
    (value) => {
      status = value;
      showEndDateLabel();
      // Choosing "Finished": jump to the last aired episode.
      const max = maxEpisode(item);
      if (value === "Finished" && max !== null) episodeInput.value = max;
    });
  showEndDateLabel();

  return {
    nodes: [
      el("h3", { class: "modal-label" }, "My status"),
      statusSwitch,
      el("h3", { class: "modal-label" }, "Progress (last episode watched)"),
      el("div", { class: "progress-row" }, "Episode ", episodeInput, item.episodes ? ` of ${item.episodes}` : "")
    ],
    validate: () => animeProgressProblem(item, parseInt(episodeInput.value, 10)),
    apply(item) {
      const episode = parseInt(episodeInput.value, 10);
      if (episode !== animeProgress(item)) item.progressDate = todayString();
      item.progress = episode;
      item.myStatus = status;
    }
  };
}

// ---------- The Anime list ----------

LIST_CONFIGS.anime = {
  store: "anime",            // the IndexedDB drawer
  singular: "anime",
  plural: "anime",
  laterLabel: "Watch later",
  doneAction: (item) => (isFilmLike(item) ? "Watched" : "Start"),

  // My list opens sorted by "Last updated"; Watch later by "Date added".
  defaultSort: {
    later: { key: "listedAt", dir: "desc" },
    mine: { key: "updatedAt", dir: "desc" }
  },

  needsKey: () => null, // AniList needs no key

  // Search by name: the choices shown in the "+ Add" pop-up (18+ entries are left out).
  async search(query) {
    const data = await anilist(SEARCH_QUERY, { search: query });
    return data.Page.media.map((m) => {
      const format = ANIME_FORMATS[m.format] || codeToWords(m.format);
      return {
        id: m.id,
        title: titleOf(m.title),
        year: m.seasonYear || (m.startDate && m.startDate.year) || null,
        subtitle: [format, m.episodes ? `${m.episodes} ep` : ""].filter(Boolean).join(" · "),
        overview: cleanDescription(m.description),
        thumb: (m.coverImage && m.coverImage.medium) || null
      };
    });
  },

  // Everything we save about one entry (one request).
  async fetchDetails(id) {
    const m = (await anilist(DETAILS_QUERY, { id })).Media;
    return Object.assign({
      title: titleOf(m.title),
      originalTitle: m.title && m.title.english && m.title.romaji !== m.title.english ? m.title.romaji : "", // for searching only
      format: ANIME_FORMATS[m.format] || codeToWords(m.format),
      seasonText: m.season && m.seasonYear ? `${codeToWords(m.season)} ${m.seasonYear}` : "",
      year: m.seasonYear || (m.startDate && m.startDate.year) || null,
      startDate: fuzzyDate(m.startDate),
      duration: m.duration || null,
      source: codeToWords(m.source),
      genres: m.genres || [],
      studios: ((m.studios && m.studios.nodes) || []).map((s) => s.name),
      directors: directorsFrom(m.staff),
      synopsis: cleanDescription(m.description),
      poster: (m.coverImage && m.coverImage.large) || null,
      anilistUrl: m.siteUrl || `https://anilist.co/anime/${m.id}`,
      malId: m.idMal || null
    }, changingFrom(m));
  },

  // Daily update: 25 entries per request (only the parts that change).
  async fetchMany(ids) {
    const data = await anilist(MANY_QUERY, { ids });
    return new Map(data.Page.media.map((m) => [m.id, changingFrom(m)]));
  },

  // Newer info from AniList: notice new episodes, a status change to Finished/Cancelled,
  // and a new sequel. These are events (tags + "Last updated").
  mergeFresh(item, fresh) {
    const wasOver = ANIME_OVER.includes(item.showStatus);
    const oldAired = item.airedCount || 0;
    const oldSequels = new Set((item.relations || []).filter((r) => r.relation === "SEQUEL").map((r) => r.id));
    Object.assign(item, fresh);
    const now = Date.now();
    if ((item.airedCount || 0) > oldAired) item.airedChangedAt = now;
    if ((item.relations || []).some((r) => r.relation === "SEQUEL" && !oldSequels.has(r.id))) item.sequelAddedAt = now;
    if (!wasOver && ANIME_OVER.includes(item.showStatus)) {
      item.statusChangedAt = now;
      // Caught up when it ended: Finished, dated the day of your last progress change.
      if (item.list === "mine" && !isFilmLike(item) && item.myStatus === "Ongoing" && caughtUp(item)) {
        item.myStatus = "Finished";
        item.finishedDate = item.progressDate || null;
      }
    }
  },

  posterUrl: (url) => url, // AniList gives the full picture address

  // Added straight to My list: Finished (series-like: up to the last aired episode).
  initMine(item) {
    item.myStatus = "Finished";
    if (!isFilmLike(item)) item.progress = maxEpisode(item) || 0;
  },

  rowTags(item) {
    const tags = [];
    if (animeHasNew(item)) tags.push({ text: "New", className: "tag-new" });
    if (animeHasSequel(item)) tags.push({ text: "Sequel", className: "tag-new" });
    if (animeHasOver(item)) tags.push({ text: item.showStatus, className: "tag-over" });
    return tags;
  },

  // "Last updated": the latest of your own changes and events.
  sortValue(item, key) {
    if (key !== "updatedAt") return item[key];
    let value = item.updatedAt || item.listedAt || 0;
    value = Math.max(value, item.statusChangedAt || 0, item.sequelAddedAt || 0);
    if ((item.airedCount || 0) > animeProgress(item)) value = Math.max(value, item.airedChangedAt || 0);
    return value;
  },

  // Daily update: everything in My list (to notice new sequels) and anything still airing.
  needsRefresh: (item) => item.list === "mine" || !ANIME_OVER.includes(item.showStatus),

  checkButton: {
    label: "Check all for updates now",
    which: () => true
  },

  modalExtras: animeModalExtras,

  // Film-like: "Watched on". Series-like: "Started on" + "Finished on" (or "Abandoned on").
  dateFields: (item) => (isFilmLike(item)
    ? [{ key: "watchedDate", label: "Watched on", defaultOn: (mode, i) => (mode === "edit" ? !!i.watchedDate : true) }]
    : [
        { key: "startedDate", label: "Started on",
          defaultOn: (mode, i) => (mode === "done" ? true : mode === "new" ? false : !!i.startedDate) },
        { key: "finishedDate", label: "Finished on",
          defaultOn: (mode, i) => (mode === "edit" ? !!i.finishedDate : false) }
      ]),

  // The opened details, in this order.
  detailRows(item) {
    const film = isFilmLike(item);
    const aired = item.startDate ? shortDate(item.startDate) + (item.endDate && item.endDate !== item.startDate
      ? ` – ${shortDate(item.endDate)}` : ANIME_OVER.includes(item.showStatus) ? "" : " –") : "";
    let episodes = "";
    if (item.episodes && item.airedCount !== null && item.airedCount !== undefined && item.airedCount < item.episodes) {
      episodes = `${item.airedCount} of ${item.episodes} aired`;
    } else if (item.episodes) {
      episodes = String(item.episodes);
    } else if (item.airedCount) {
      episodes = `${item.airedCount} aired so far`;
    }
    return [
      ["Format", item.format],
      ["Season", item.seasonText],
      [film ? "Released" : "Aired", aired],
      ["Status", item.showStatus],
      film ? ["Length", formatRuntime(item.duration)] : ["Episodes", episodes],
      film ? null : ["Next episode", item.nextEpisode ? `Ep ${item.nextEpisode.episode} · ${formatDate(item.nextEpisode.date)}` : ""],
      film ? null : ["Episode length", formatRuntime(item.duration)],
      ["Studios", item.studios],
      ["Director", item.directors],
      ["Source", item.source],
      ["Genres", item.genres]
    ].filter(Boolean);
  },

  // Your own part of the details (My list only).
  myRows(item, ctx) {
    if (isFilmLike(item)) {
      return [
        ["My rating", `★ ${formatRating(item.myRating || 0)} / 10`],
        ["Review", item.review, "justify"],
        ["Watched on", item.watchedDate ? formatDate(item.watchedDate) : "—"]
      ];
    }
    const max = maxEpisode(item);
    // Abandoned: +1 is off (change the episode with Edit instead).
    const canAdd = item.myStatus !== "Abandoned" && (max === null || animeProgress(item) < max);
    const plusOne = el("button", {
      type: "button", class: "plus-one", disabled: !canAdd,
      onclick: async () => {
        const next = animeProgress(item) + 1;
        const limit = maxEpisode(item);
        if (limit !== null && next > limit) return;
        item.progress = next;
        item.progressDate = todayString();
        // Reached the last episode of an entry that is over: Finished, today.
        if (ANIME_OVER.includes(item.showStatus) && limit !== null && next >= limit) {
          item.myStatus = "Finished";
          item.finishedDate = todayString();
        }
        await ctx.save();
      }
    }, "+1");
    return [
      ["My status", item.myStatus],
      ["Progress", el("span", {}, animeProgressText(item) + " ", plusOne)],
      ["My rating", `★ ${formatRating(item.myRating || 0)} / 10`],
      ["Review", item.review, "justify"],
      ["Started on", item.startedDate ? formatDate(item.startedDate) : "—"],
      [item.myStatus === "Abandoned" ? "Abandoned on" : "Finished on", item.finishedDate ? formatDate(item.finishedDate) : "—"]
    ];
  },

  detailExtras: (item) => franchiseSection(item),

  links: (item) => [
    ["AniList", item.anilistUrl],
    item.malId && ["MyAnimeList", `https://myanimelist.net/anime/${item.malId}`]
  ].filter(Boolean),

  sorts: [
    { key: "updatedAt", label: "Last updated" },
    { key: "listedAt", label: "Date added" },
    { key: "title", label: "Title" },
    { key: "year", label: "Year" },
    { key: "myRating", label: "My rating" },
    { key: "episodes", label: "Length (episodes)" }
  ],

  filters: [
    { key: "studios", label: "Studios" },
    { key: "directors", label: "Director" },
    { key: "format", label: "Format" },
    { key: "source", label: "Source" },
    { key: "genres", label: "Genres" },
    { key: "showStatus", label: "Airing status" },
    { key: "myStatus", label: "My status" },
    { key: "episodes", label: "Episodes more than", type: "min", unit: "episodes" }
  ]
};
