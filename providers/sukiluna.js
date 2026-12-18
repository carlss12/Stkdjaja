// Sukiluna para Nuvio (películas y series)
var VERSION = "1.0.1";
var DEBUG = false;
var BASE = "https://anyway-eng-immediate-pete.trycloudflare.com";
var TMDB_KEY = "439c478a771f35c05022f9feabcca01c";

function getJson(url) {
  return fetch(url, { headers: { Accept: "application/json" } }).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  });
}

function api(path) {
  return getJson(BASE + path).then(function (body) {
    if (!body || body.ok !== true) throw new Error((body && body.message) || "respuesta no válida");
    return body.data;
  });
}

function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(?\b(19|20)\d\d\)?\s*$/, "")
    .replace(/&/g, " y ")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function seasonOf(title) {
  var m = String(title).match(/(?:temporada|season|\bt|\bs)\s*(\d{1,2})\s*\)?\s*$/i);
  return m ? Number(m[1]) : 0;
}

function yearOf(item) {
  if (item.year) return String(item.year);
  var m = String(item.title).match(/\b(19|20)\d\d\)?\s*$/);
  return m ? m[0].slice(0, 4) : "";
}

function score(item, info, isTv, season) {
  var s = seasonOf(item.title);
  var title = norm(String(item.title).replace(/(?:temporada|season|\bt|\bs)\s*\d{1,2}\s*\)?\s*$/i, ""));
  if (info.titles.map(norm).indexOf(title) < 0) return 0;
  if ((item.kind === "series") !== isTv) return 0;
  if (isTv && s && s !== season) return 0;
  var year = yearOf(item);
  if (!isTv && year && info.year && Math.abs(Number(year) - Number(info.year)) > 1) return 0;
  return 1 + (year === info.year ? 2 : 0) + (s === season ? 4 : 0);
}

function tmdbInfo(id, isTv) {
  var url = "https://api.themoviedb.org/3/" + (isTv ? "tv/" : "movie/") + id + "?api_key=" + TMDB_KEY;
  return Promise.all([getJson(url + "&language=es-MX"), getJson(url + "&language=es-ES"), getJson(url + "&language=en-US")])
    .then(function (list) {
      var titles = [];
      list.forEach(function (d) {
        [d.title || d.name, d.original_title || d.original_name].forEach(function (t) {
          if (t && norm(t) && titles.indexOf(t) < 0) titles.push(t);
        });
      });
      var d = list[0];
      return { titles: titles, year: String(d.release_date || d.first_air_date || "").slice(0, 4) };
    });
}

function findItem(info, isTv, season, seen) {
  var i = 0;
  function next() {
    if (i >= info.titles.length) return Promise.resolve(null);
    var q = info.titles[i++];
    return api("/api/search?q=" + encodeURIComponent(q)).then(function (data) {
      var best = null, bestScore = 0;
      (data.items || []).forEach(function (item) {
        if (seen.length < 4 && seen.indexOf(item.title) < 0) seen.push(item.title);
        var points = score(item, info, isTv, season);
        if (points > bestScore) { best = item; bestScore = points; }
      });
      return best || next();
    });
  }
  return next();
}

function bare(ref) {
  var t = String(ref), cut = t.indexOf(":");
  return cut >= 0 ? t.slice(cut + 1) : t;
}

function diag(message) {
  if (!DEBUG) return [];
  return [{
    name: "Sukiluna " + VERSION + " · DIAG",
    title: message,
    url: "https://example.com/diagnostico.m3u8",
    quality: "DIAG"
  }];
}

function getStreams(tmdbId, mediaType, season, episode) {
  var isTv = mediaType === "tv" || mediaType === "series";
  var s = Number(season || 1), e = Number(episode || 1);
  var step = "TMDB";
  var seen = [];

  return tmdbInfo(tmdbId, isTv).then(function (info) {
    step = "búsqueda";
    return findItem(info, isTv, s, seen).then(function (item) {
      if (!item) {
        return diag("No encontrado: " + info.titles[0] + " (" + info.year + "). El servidor mostró: " + (seen.join(" | ") || "nada"));
      }
      var refPromise = Promise.resolve(String(item.ref));
      if (isTv) {
        step = "episodios";
        refPromise = api("/api/episodes?code=" + encodeURIComponent(bare(item.ref))).then(function (data) {
          var list = data.episodes || [];
          var found = null;
          list.forEach(function (ep, idx) {
            if (Number(ep.season || 1) === (seasonOf(item.title) ? Number(list[0].season || 1) : s) &&
                Number(ep.number || idx + 1) === e) found = ep;
          });
          if (!found) throw new Error("no está T" + s + "E" + e + " en " + item.title + " (" + list.length + " episodios)");
          return String(found.ref);
        });
      }
      return refPromise.then(function (ref) {
        step = "enlace";
        var cut = ref.indexOf(":");
        var kind = cut >= 0 ? ref.slice(0, cut) : "movie";
        return api("/api/resolve?code=" + encodeURIComponent(bare(ref)) + "&kind=" + encodeURIComponent(kind));
      }).then(function (data) {
        var url = data.playlist ? BASE + data.playlist : data.url;
        if (!url) throw new Error("el servidor no dio enlace");
        var stream = {
          name: "Sukiluna " + VERSION,
          title: item.title + (isTv ? " T" + s + "E" + e : ""),
          url: url,
          quality: "Auto",
          headers: data.headers || {}
        };
        if (data.subtitles && data.subtitles.length) stream.subtitles = data.subtitles;
        return [stream];
      });
    });
  }).catch(function (err) {
    return diag("Falló en " + step + ": " + ((err && err.message) || err));
  });
}

module.exports = { getStreams: getStreams };
