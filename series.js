// series.js: what is special about the Series list (data from TMDB).
// Everything else (rows, swipe, rating pop-up, sort, filter) is in lists.js.
// Uses tmdbJson() and TMDB_IMG from films.js.

const MY_STATUSES = ["Ongoing", "Finished", "Abandoned"];
const OVER_STATUSES = ["Ended", "Canceled"]; // TMDB statuses of shows that won't continue

// ---------- Episodes and progress ----------
// Progress = the last episode you watched: { season: 2, episode: 5 }.
// { season: 1, episode: 0 } means "not started".

const NOT_STARTED = { season: 1, episode: 0 };

// Which comes first: negative = a is earlier, 0 = same, positive = a is later.
function compareEpisodes(a, b) {
  return a.season - b.season || a.episode - b.episode;
}

function progressOf(item) {
  return item.progress || NOT_STARTED;
}

// Seasons that have episodes, in order (Specials are already left out).
function realSeasons(item) {
  return (item.seasons || []).filter((s) => s.count > 0).sort((a, b) => a.n - b.n);
}

// The episode after your progress, or null if there's no aired episode after it.
// Knows how many episodes each season has: after the last one of season 2 comes S3E1.
function nextEpisode(item) {
  if (!item.lastAired) return null; // nothing has aired yet
  const p = progressOf(item);
  const seasons = realSeasons(item);
  const currentSeason = seasons.find((s) => s.n === p.season);
  let next = null;
  if (currentSeason && p.episode < currentSeason.count) {
    next = { season: p.season, episode: p.episode + 1 };
  } else {
    const later = seasons.find((s) => s.n > p.season);
    if (later) next = { season: later.n, episode: 1 };
  }
  // Only episodes that have already aired.
  if (!next || compareEpisodes(next, item.lastAired) > 0) return null;
  return next;
}

// Is this progress possible? Returns a message if not, or null if it's fine.
// (So S11E65, or S2E0, can't be saved.)
function progressProblem(item, season, episode) {
  if (!Number.isInteger(season) || !Number.isInteger(episode)) return "Please enter the season and episode numbers.";
  if (season === 1 && episode === 0) return null; // not started
  const aired = item.lastAired;
  if (!aired) return "No episodes have aired yet, so progress must stay at Season 1, Episode 0 (not started).";
  const latest = `The latest aired episode is S${aired.season}E${aired.episode}.`;
  const s = realSeasons(item).find((x) => x.n === season);
  if (!s) return `There is no season ${season}. ${latest}`;
  if (episode < 1) return "The episode must be 1 or more (only Season 1, Episode 0 means \"not started\").";
  if (episode > s.count) return `Season ${season} has only ${s.count} episode${s.count === 1 ? "" : "s"}.`;
  if (compareEpisodes({ season, episode }, aired) > 0) return `S${season}E${episode} hasn't aired yet. ${latest}`;
  return null;
}

// "S2E5 (15 of 62)" or "Not started"
function progressText(item) {
  const p = progressOf(item);
  if (p.season === 1 && p.episode === 0) return "Not started";
  let number = p.episode;
  for (const s of item.seasons || []) if (s.n < p.season) number += s.count;
  return `S${p.season}E${p.episode}` + (item.episodeCount ? ` (${number} of ${item.episodeCount})` : "");
}

// An aired episode you haven't watched, which came out after `sinceTime`.
function airedAfter(item, sinceTime) {
  return item.list === "mine" &&
         item.myStatus !== "Abandoned" &&
         !!item.lastAired && !!item.lastAired.date &&
         compareEpisodes(item.lastAired, progressOf(item)) > 0 &&
         item.lastAired.date > dayOf(sinceTime || 0);
}

// Tag "New": a new episode is out since you last changed or opened it.
// Shown for Ongoing and Finished shows (a revived show stays Finished, but gets "New").
function hasNewTag(item) {
  return (item.myStatus === "Ongoing" || item.myStatus === "Finished") &&
         airedAfter(item, Math.max(item.updatedAt || 0, item.seenAt || 0));
}

// Tag "Ended"/"Canceled": TMDB changed the status while the show was in your list,
// and you haven't opened its details since.
function hasOverTag(item) {
  return item.list === "mine" &&
         item.myStatus !== "Abandoned" &&
         OVER_STATUSES.includes(item.showStatus) &&
         (item.statusChangedAt || 0) > (item.seenAt || 0);
}

// "2011–2019", "2022–" (still running), or "2008"
function yearsText(item) {
  const first = yearOf(item.firstAirDate);
  if (!first) return "";
  const last = yearOf(item.lastAirDate);
  if (OVER_STATUSES.includes(item.showStatus)) return last && last !== first ? `${first}–${last}` : String(first);
  return `${first}–`;
}

// The average of the rated seasons, to 0.1 (unrated seasons are skipped).
function seasonAverage(seasonRatings) {
  const ratings = Object.values(seasonRatings || {}).map((s) => s.rating).filter((r) => r > 0);
  if (!ratings.length) return 0;
  return Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10;
}

function ratedSeasonCount(seasonRatings) {
  return Object.values(seasonRatings || {}).filter((s) => s.rating > 0).length;
}

// ---------- One season's crew (loaded only when you tap that season) ----------

const seasonCache = new Map();  // "id-season" -> loaded info (kept while the app is open)
const openSeasons = new Map();  // series id -> set of open season numbers

async function loadSeason(id, n) {
  const cacheKey = `${id}-${n}`;
  if (seasonCache.has(cacheKey)) return seasonCache.get(cacheKey);
  const d = await tmdbJson(`/tv/${id}/season/${n}`, { append_to_response: "aggregate_credits", language: "en-US" });
  const episodes = d.episodes || [];
  const unique = (names) => [...new Set(names)];
  const crewOf = (test) => unique(episodes.flatMap((e) => (e.crew || []).filter(test).map((p) => p.name)));
  const runtimes = episodes.map((e) => e.runtime).filter((r) => r > 0);
  const execs = ((d.aggregate_credits && d.aggregate_credits.crew) || [])
    .filter((p) => (p.jobs || []).some((j) => j.job === "Executive Producer"))
    .sort((a, b) => (b.total_episode_count || 0) - (a.total_episode_count || 0))
    .map((p) => p.name);
  const info = {
    runtime: runtimes.length ? [Math.min(...runtimes), Math.max(...runtimes)] : null,
    directors: crewOf((p) => p.job === "Director"),
    writers: crewOf((p) => p.department === "Writing"),
    executiveProducers: unique(execs)
  };
  seasonCache.set(cacheKey, info);
  return info;
}

// The "Seasons" part of the details: one line per season (with your season rating),
// tap to open your season review and its crew.
function seasonsSection(item) {
  const seasons = (item.seasons || []).slice().sort((a, b) => a.n - b.n);
  if (!seasons.length) return [];
  if (!openSeasons.has(item.id)) openSeasons.set(item.id, new Set());
  const open = openSeasons.get(item.id);
  const mine = item.list === "mine" ? item.seasonRatings || {} : {};

  const section = el("div", { class: "seasons" }, el("h4", {}, "Seasons"));
  for (const s of seasons) {
    const block = el("div", { class: "season" });
    const year = yearOf(s.airDate);
    const my = mine[s.n] || {};
    const label = `Season ${s.n} · ` + (year ? `${year} · ` : "not aired yet · ") +
                  `${s.count} episode${s.count === 1 ? "" : "s"}` +
                  (my.rating > 0 ? ` · ★ ${formatRating(my.rating)}` : "");

    async function draw() {
      const isOpen = open.has(s.n);
      const header = el("button", {
        type: "button", class: "season-btn",
        onclick: () => {
          if (open.has(s.n)) open.delete(s.n);
          else open.add(s.n);
          draw();
        }
      }, (isOpen ? "▾ " : "▸ ") + label);
      block.replaceChildren(header);
      if (!isOpen) return;

      const body = el("div", { class: "season-body" });
      if (my.review) body.append(el("div", { class: "my-row justify" }, el("strong", {}, "My review: "), my.review));
      const crew = el("div", {}, el("span", { class: "hint" }, "Loading…"));
      body.append(crew);
      block.append(body);
      let info;
      try {
        info = await loadSeason(item.id, s.n);
      } catch (e) {
        crew.replaceChildren(el("span", { class: "hint" }, e.message));
        return;
      }
      if (!open.has(s.n)) return; // closed again while loading
      const dl = el("dl");
      const add = (name, value) => {
        if (!value || (Array.isArray(value) && !value.length)) return;
        dl.append(el("dt", {}, name), el("dd", {}, Array.isArray(value) ? collapsibleList(value) : value));
      };
      if (info.runtime) {
        const [min, max] = info.runtime;
        add("Episode length", min === max ? formatRuntime(min) : `${formatRuntime(min)}–${formatRuntime(max)}`);
      }
      add("Directors", info.directors);
      add("Writers", info.writers);
      add("Executive producers", info.executiveProducers);
      crew.replaceChildren(dl.children.length ? dl : el("span", { class: "hint" }, "No crew listed for this season yet."));
    }
    draw();
    section.append(block);
  }
  return [section];
}

// ---------- The rating pop-up's Series parts ----------

// Rating mode switch, season ratings, My status, Progress, and the "Finished/Abandoned on" label.
function seriesModalExtras(item, mode, { stars, dates }) {
  let status = mode === "done" ? "Ongoing" : item.myStatus || "Finished";
  let ratingMode = item.ratingMode || "whole";
  const p = progressOf(item);

  // ----- Progress -----
  const seasonInput = el("input", { type: "number", min: "1", value: p.season });
  const episodeInput = el("input", { type: "number", min: "0", value: p.episode });

  // ----- Season ratings (each season you've reached: stars + quick answers + review) -----
  const saved = item.seasonRatings || {};
  const seasonsBox = el("div", { class: "season-ratings" });
  const seasonParts = realSeasons(item)
    .filter((s) => item.lastAired && s.n <= item.lastAired.season) // aired seasons only
    .map((s) => {
      const picker = makeStarPicker((saved[s.n] || {}).rating, "small");
      const review = makeReviewInput((saved[s.n] || {}).review, `Season ${s.n} review…`);
      const body = el("div", { class: "season-rate-body" }, picker.node, ...review.nodes);
      body.hidden = true;
      const header = el("button", { type: "button", class: "season-btn" });
      const paintHeader = () => {
        const r = picker.get();
        header.textContent = `${body.hidden ? "▸" : "▾"} Season ${s.n}` + (r > 0 ? ` · ★ ${formatRating(r)}` : "");
      };
      header.addEventListener("click", () => { body.hidden = !body.hidden; paintHeader(); });
      picker.onChange(paintHeader);
      paintHeader();
      const block = el("div", {}, header, body);
      seasonsBox.append(block);
      return { n: s.n, picker, review, block };
    });
  // Show the seasons up to your progress (all of them once Finished).
  function showReachedSeasons() {
    const reached = parseInt(seasonInput.value, 10) || 1;
    for (const part of seasonParts) part.block.hidden = part.n > reached;
  }
  seasonInput.addEventListener("input", showReachedSeasons);
  showReachedSeasons();

  // ----- Whole series | By season -----
  function showRatingMode() {
    stars.node.hidden = ratingMode !== "whole";
    seasonsBox.hidden = ratingMode !== "seasons";
  }
  const modeSwitch = segmented(
    [{ value: "whole", label: "Whole series" }, { value: "seasons", label: "By season" }],
    ratingMode,
    (value) => {
      // Only one system counts: switching removes the other one's ratings (reviews stay).
      if (value === "seasons" && stars.get() > 0 &&
          !confirm("Switch to rating by season? Your whole-series rating will be removed. Reviews stay.")) return false;
      if (value === "whole" && seasonParts.some((part) => part.picker.get() > 0) &&
          !confirm("Switch to rating the whole series? All season ratings will be removed. Reviews stay.")) return false;
      if (value === "seasons") stars.set(0);
      else seasonParts.forEach((part) => part.picker.set(0));
      ratingMode = value;
      showRatingMode();
    });
  showRatingMode();

  // ----- My status -----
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
      // Choosing "Finished": jump the progress to the last aired episode.
      if (value === "Finished" && item.lastAired) {
        seasonInput.value = item.lastAired.season;
        episodeInput.value = item.lastAired.episode;
        showReachedSeasons();
      }
    });
  showEndDateLabel();

  return {
    top: [el("h3", { class: "modal-label" }, "Rating"), modeSwitch],
    afterStars: [seasonsBox],
    nodes: [
      el("h3", { class: "modal-label" }, "My status"),
      statusSwitch,
      el("h3", { class: "modal-label" }, "Progress (last episode watched)"),
      el("div", { class: "progress-row" }, "Season ", seasonInput, " Episode ", episodeInput)
    ],
    validate: () => progressProblem(item, parseInt(seasonInput.value, 10), parseInt(episodeInput.value, 10)),
    apply(item) {
      const newProgress = { season: parseInt(seasonInput.value, 10), episode: parseInt(episodeInput.value, 10) };
      if (compareEpisodes(newProgress, progressOf(item)) !== 0) item.progressDate = todayString();
      item.progress = newProgress;
      item.myStatus = status;
      item.ratingMode = ratingMode;
      const seasonRatings = {};
      for (const part of seasonParts) {
        const rating = part.picker.get();
        const review = part.review.get();
        if (rating > 0 || review) seasonRatings[part.n] = { rating, review };
      }
      // Reviews of seasons not shown here (e.g. not aired any more) are kept as they were.
      for (const [n, s] of Object.entries(saved)) {
        if (!seasonRatings[n] && s.review && !seasonParts.some((part) => String(part.n) === n)) {
          seasonRatings[n] = { rating: 0, review: s.review };
        }
      }
      item.seasonRatings = seasonRatings;
      if (ratingMode === "seasons") item.myRating = seasonAverage(seasonRatings);
    }
  };
}

// ---------- The Series list ----------

LIST_CONFIGS.series = {
  store: "series",           // the IndexedDB drawer
  singular: "series",
  plural: "series",
  laterLabel: "Watch later",
  doneAction: "Start",       // swipe button on Watch later

  // My list opens sorted by "Last updated"; Watch later by "Date added".
  defaultSort: {
    later: { key: "listedAt", dir: "desc" },
    mine: { key: "updatedAt", dir: "desc" }
  },

  needsKey: () => (loadApiKeys().tmdb ? null : "Add your TMDB key in ☰ → Settings first."),

  // Search by name: the choices shown in the "+ Add" pop-up.
  async search(query) {
    const data = await tmdbJson("/search/tv", { query, include_adult: "false", language: "en-US" });
    return data.results.map((r) => ({
      id: r.id,
      title: r.name,
      year: yearOf(r.first_air_date),
      subtitle: r.original_name && r.original_name !== r.name ? r.original_name : "",
      overview: r.overview,
      thumb: r.poster_path ? TMDB_IMG + "w92" + r.poster_path : null
    }));
  },

  // Everything we save about one series (one request: details + crew of all seasons + IMDb id).
  async fetchDetails(id) {
    const d = await tmdbJson(`/tv/${id}`, { append_to_response: "aggregate_credits,external_ids", language: "en-US" });
    const execs = ((d.aggregate_credits && d.aggregate_credits.crew) || [])
      .filter((p) => (p.jobs || []).some((j) => j.job === "Executive Producer"))
      .sort((a, b) => (b.total_episode_count || 0) - (a.total_episode_count || 0)) // the main ones first
      .map((p) => p.name);
    const episode = (e) => (e ? { season: e.season_number, episode: e.episode_number, date: e.air_date || "" } : null);
    return {
      title: d.name,
      originalTitle: d.original_name && d.original_name !== d.name ? d.original_name : "",
      firstAirDate: d.first_air_date || "",
      lastAirDate: d.last_air_date || "",
      year: yearOf(d.first_air_date),
      showStatus: d.status || "",
      seasonCount: d.number_of_seasons || 0,
      episodeCount: d.number_of_episodes || 0,
      seasons: (d.seasons || [])
        .filter((s) => s.season_number > 0) // skip "Specials"
        .map((s) => ({ n: s.season_number, count: s.episode_count || 0, airDate: s.air_date || "" })),
      lastAired: episode(d.last_episode_to_air),
      nextEpisode: episode(d.next_episode_to_air),
      episodeRuntime: (d.episode_run_time && d.episode_run_time[0]) ||
                      (d.last_episode_to_air && d.last_episode_to_air.runtime) || null,
      creators: (d.created_by || []).map((p) => p.name),
      executiveProducers: [...new Set(execs)],
      networks: (d.networks || []).map((n) => n.name),
      companies: (d.production_companies || []).map((x) => x.name),
      countries: (d.production_countries || []).map((x) => x.name),
      genres: (d.genres || []).map((g) => g.name),
      synopsis: d.overview || "",
      poster: d.poster_path || null,
      imdbId: (d.external_ids && d.external_ids.imdb_id) || null
    };
  },

  // Newer info from TMDB. Notices when a show becomes Ended/Canceled while it's in your list:
  // that's an event (tag + "Last updated"), and if you're caught up, it becomes Finished,
  // dated the day of your last progress change.
  mergeFresh(item, fresh) {
    const wasOver = OVER_STATUSES.includes(item.showStatus);
    Object.assign(item, fresh);
    if (!wasOver && OVER_STATUSES.includes(item.showStatus)) {
      item.statusChangedAt = Date.now();
      if (item.list === "mine" && item.myStatus === "Ongoing" &&
          item.lastAired && compareEpisodes(progressOf(item), item.lastAired) >= 0) {
        item.myStatus = "Finished";
        item.finishedDate = item.progressDate || null;
      }
    }
  },

  posterUrl: (path) => TMDB_IMG + "w342" + path,

  // Added straight to My list: Finished, up to the last aired episode.
  initMine(item) {
    item.myStatus = "Finished";
    item.progress = item.lastAired
      ? { season: item.lastAired.season, episode: item.lastAired.episode }
      : NOT_STARTED;
  },

  // Small tags on the row (they disappear once you open the details).
  rowTags(item) {
    const tags = [];
    if (hasNewTag(item)) tags.push({ text: "New", className: "tag-new" });
    if (hasOverTag(item)) tags.push({ text: item.showStatus, className: "tag-over" });
    return tags;
  },

  // "Last updated": the latest of your own changes and events
  // (a new episode you haven't watched, or the show becoming Ended/Canceled).
  sortValue(item, key) {
    if (key !== "updatedAt") return item[key];
    let value = item.updatedAt || item.listedAt || 0;
    if (item.statusChangedAt) value = Math.max(value, item.statusChangedAt);
    if (airedAfter(item, item.updatedAt)) value = Math.max(value, Date.parse(item.lastAired.date));
    return value;
  },

  // The daily update skips shows that are over (they don't change any more).
  needsRefresh: (item) => !OVER_STATUSES.includes(item.showStatus),

  // …but this button checks them on request (e.g. for revivals).
  checkButton: {
    label: "Check ended & canceled shows",
    which: (item) => OVER_STATUSES.includes(item.showStatus)
  },

  modalExtras: seriesModalExtras,

  // Dates in the rating pop-up. Start: "Started on" is on (today).
  // Added straight to My list: both off. Edit: on only if a date was saved.
  // (The second one is called "Abandoned on" when the status is Abandoned.)
  dateFields: [
    { key: "startedDate", label: "Started on",
      defaultOn: (mode, item) => (mode === "done" ? true : mode === "new" ? false : !!item.startedDate) },
    { key: "finishedDate", label: "Finished on",
      defaultOn: (mode, item) => (mode === "edit" ? !!item.finishedDate : false) }
  ],

  // The opened details, in this order. Lists longer than 2 fold into "+N more".
  detailRows: (item) => [
    ["Original title", item.originalTitle],
    ["Years", yearsText(item)],
    ["Show status", item.showStatus],
    ["Seasons", item.seasonCount ? `${item.seasonCount} season${item.seasonCount === 1 ? "" : "s"} · ${item.episodeCount} episodes` : ""],
    ["Next episode", item.nextEpisode
      ? `S${item.nextEpisode.season}E${item.nextEpisode.episode}` + (item.nextEpisode.date ? ` · ${formatDate(item.nextEpisode.date)}` : "")
      : ""],
    ["Episode length", formatRuntime(item.episodeRuntime)],
    ["Creators", item.creators],
    ["Executive producers", item.executiveProducers],
    ["Networks", item.networks],
    ["Production companies", item.companies],
    ["Countries", item.countries],
    ["Genres", item.genres]
  ],

  // Your own part of the details (My list only), with the +1 button.
  myRows(item, ctx) {
    const next = nextEpisode(item);
    // Abandoned: +1 is off (change the episode with Edit instead).
    const plusOne = el("button", {
      type: "button", class: "plus-one", disabled: !next || item.myStatus === "Abandoned",
      onclick: async () => {
        const n = nextEpisode(item);
        if (!n) return;
        item.progress = n;
        item.progressDate = todayString();
        // Reached the very last episode of a show that is over: Finished, today.
        if (OVER_STATUSES.includes(item.showStatus) && compareEpisodes(n, item.lastAired) >= 0) {
          item.myStatus = "Finished";
          item.finishedDate = todayString();
        }
        await ctx.save();
      }
    }, "+1");
    const bySeason = item.ratingMode === "seasons";
    const rated = ratedSeasonCount(item.seasonRatings);
    return [
      ["My status", item.myStatus],
      ["Progress", el("span", {}, progressText(item) + " ", plusOne)],
      ["My rating", `★ ${formatRating(item.myRating || 0)} / 10` +
        (bySeason ? ` (average of ${rated} season${rated === 1 ? "" : "s"})` : "")],
      ["Review", item.review, "justify"],
      ["Started on", item.startedDate ? formatDate(item.startedDate) : "—"],
      [item.myStatus === "Abandoned" ? "Abandoned on" : "Finished on", item.finishedDate ? formatDate(item.finishedDate) : "—"]
    ];
  },

  detailExtras: (item) => seasonsSection(item),

  links: (item) => [
    item.imdbId && ["IMDb", `https://www.imdb.com/title/${item.imdbId}/`],
    ["TMDB", `https://www.themoviedb.org/tv/${item.id}`]
  ].filter(Boolean),

  sorts: [
    { key: "updatedAt", label: "Last updated" },
    { key: "listedAt", label: "Date added" },
    { key: "title", label: "Title" },
    { key: "year", label: "Year" },
    { key: "myRating", label: "My rating" },
    { key: "episodeCount", label: "Length (episodes)" }
  ],

  filters: [
    { key: "creators", label: "Creators" },
    { key: "executiveProducers", label: "Executive producers" },
    { key: "networks", label: "Networks" },
    { key: "companies", label: "Production companies" },
    { key: "countries", label: "Countries" },
    { key: "genres", label: "Genres" },
    { key: "showStatus", label: "Show status" },
    { key: "myStatus", label: "My status" },
    { key: "episodeRuntime", label: "Episode length longer than", type: "min", unit: "min" }
  ]
};
