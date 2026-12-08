// films.js: what is special about the Films list (data from TMDB).
// Everything else (rows, swipe, rating pop-up, sort, filter) is in lists.js.

const TMDB_IMG = "https://image.tmdb.org/t/p/";

// Ask TMDB and turn problems into plain-English messages.
async function tmdbJson(path, params) {
  let response;
  try {
    response = await tmdbFetch(path, params);
  } catch (e) {
    throw new Error("Couldn't reach TMDB. Check your internet.");
  }
  if (response.status === 401) throw new Error("TMDB didn't accept your key. Check it in ☰ → Settings.");
  if (!response.ok) throw new Error(`TMDB problem (error ${response.status}). Try again later.`);
  return response.json();
}

LIST_CONFIGS.films = {
  store: "films",            // the IndexedDB drawer
  singular: "film",
  plural: "films",
  laterLabel: "Watch later",
  doneAction: "Watched",     // swipe button on Watch later

  // Dates in the rating pop-up. "Watched on" is on (today) when you mark a film as watched
  // or add it straight to My list; when editing, it is on only if a date was saved.
  dateFields: [
    { key: "watchedDate", label: "Watched on", defaultOn: (mode, item) => (mode === "edit" ? !!item.watchedDate : true) }
  ],

  // Your own part of the details (My list only).
  myRows: (item) => [
    ["My rating", `★ ${formatRating(item.myRating || 0)} / 10`],
    ["Review", item.review, "justify"],
    ["Watched on", item.watchedDate ? formatDate(item.watchedDate) : "—"]
  ],

  needsKey: () => (loadApiKeys().tmdb ? null : "Add your TMDB key in ☰ → Settings first."),

  // Search by name: the choices shown in the "+ Add" pop-up.
  async search(query) {
    const data = await tmdbJson("/search/movie", { query, include_adult: "false", language: "en-US" });
    return data.results.map((r) => ({
      id: r.id,
      title: r.title,
      year: yearOf(r.release_date),
      subtitle: r.original_title && r.original_title !== r.title ? r.original_title : "",
      overview: r.overview,
      thumb: r.poster_path ? TMDB_IMG + "w92" + r.poster_path : null
    }));
  },

  // Everything we save about one film (one request: details + cast & crew).
  async fetchDetails(id) {
    const d = await tmdbJson(`/movie/${id}`, { append_to_response: "credits", language: "en-US" });
    const crew = (d.credits && d.credits.crew) || [];
    const byJob = (job) => [...new Set(crew.filter((p) => p.job === job).map((p) => p.name))];
    return {
      title: d.title,
      originalTitle: d.original_title && d.original_title !== d.title ? d.original_title : "",
      releaseDate: d.release_date || "",
      year: yearOf(d.release_date),
      runtime: d.runtime || null,
      genres: (d.genres || []).map((g) => g.name),
      directors: byJob("Director"),
      executiveProducers: byJob("Executive Producer"),
      companies: (d.production_companies || []).map((x) => x.name),
      countries: (d.production_countries || []).map((x) => x.name),
      synopsis: d.overview || "",
      poster: d.poster_path || null,
      imdbId: d.imdb_id || null
    };
  },

  posterUrl: (path) => TMDB_IMG + "w342" + path, // sharp enough for the bigger poster on PCs

  // The opened details, in this order. Lists longer than 2 fold into "+N more".
  detailRows: (item) => [
    ["Original title", item.originalTitle],
    ["Released", formatMonthYear(item.releaseDate)],
    ["Runtime", formatRuntime(item.runtime)],
    ["Genres", item.genres],
    ["Directors", item.directors],
    ["Executive producers", item.executiveProducers],
    ["Production companies", item.companies],
    ["Countries", item.countries]
  ],

  links: (item) => [
    item.imdbId && ["IMDb", `https://www.imdb.com/title/${item.imdbId}/`],
    ["TMDB", `https://www.themoviedb.org/movie/${item.id}`]
  ].filter(Boolean),

  sorts: [
    { key: "listedAt", label: "Date added" },
    { key: "title", label: "Title" },
    { key: "year", label: "Year" },
    { key: "myRating", label: "My rating" },
    { key: "runtime", label: "Length" }
  ],

  filters: [
    { key: "directors", label: "Directors" },
    { key: "executiveProducers", label: "Executive producers" },
    { key: "countries", label: "Countries" },
    { key: "companies", label: "Production companies" },
    { key: "genres", label: "Genres" },
    { key: "runtime", label: "Runtime longer than", type: "min", unit: "min" }
  ]
};
