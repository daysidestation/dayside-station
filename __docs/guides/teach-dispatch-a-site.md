# Teach Dayside Dispatch a site

[Dayside Dispatch](../../__platforms/chromium/shell/README.md) shares the page you are looking at to a screen. It knows the sites your station has sources for, and your station looks for a video, song or picture on any other public page. For a site of your own, such as a photo server or a page you made, you can say exactly what to play.

What you write is a **mapping**: a few rules, never a script. It stays in your browser's extension. Export it to use it in another browser.

## Add one

In Dispatch's Settings, under **Your sites**, drop the mapping file on the box, or press **Choose file**. One file can hold several, with a line of `---` between them. **Write one** opens an empty one to type in.

Press **Edit** beside a site to change its mapping. With a page of the site open in another tab, **Test** shows what Share would play, the title and the cover, and the rule that found each. It sends nothing.

## Write your own

Say a site keeps its films, songs and covers on another host, and a page such as `music.example/opus/75/play/28a1` plays one of them:

```yaml
site: music.example/opus/{opus}/play/{id}
read:
  name:
    - .now-playing
    - title
play:
  - url:https://media.music.example/video/{id}.mp4
  - url:https://media.music.example/audio/{id}.mp3
title: "{name}"
cover: https://media.music.example/cover/OPUS_{opus}.jpg
author: A. Composer
```

A film has no `.mp3` and a song has no `.mp4`. The station tries each choice and plays the first that is there.

| Field | Needed | Meaning |
| --- | --- | --- |
| `site` | yes | The address it is for. `{name}` catches one part, up to the next `/`, `?`, `#` or `&`. `*` stands for anything. What follows `?` or `#` in an address counts only if you write it here. Start with `http://` for a site without https |
| `read` | no | Values from the page, each with a name of your own: a CSS selector, then `@` and an attribute (`video source @src`), or the selector alone for its text (`h1`) |
| `play` | yes | A content ID, such as `immich:{id}`, `plex:{id}` or `url:` and a web address. Up to five |
| `title`, `cover`, `length`, `author` | no | Each wins over what the station finds. `length` is seconds or `1:02:03`. `cover` must be an https address |

- `{page}` is the page's whole address.
- A list with a dash before each choice is tried from the top. Any field but `site`, and any value under `read`, can have one.
- An address may be relative to the page: `cover: /covers/{id}.jpg`.
- A line that starts with `#` is a comment.
- The first mapping whose `site` fits the page is used.

## When a site changes

- **The title or cover is gone:** the share still plays. The station uses the page's own title and cover, then the tab's title, a frame of the video or the site's icon.
- **None of the `play` choices work:** the station looks at the page itself. The share view says so in one line, and in the popout **Fix mapping** opens that mapping in Settings.
- **The page has several videos and your rule fits more than one:** none is guessed. **Test** says so. Write a selector that fits only yours, such as `#main video @src`.

## Limits

- Chrome asks once for each site whose pages a mapping reads, when you save it. A mapping that uses only the address needs no access. If you decline, the page is still read when you press the toolbar button or right-click on it.
- A right-clicked link is not open, so only its address can be used. Rules that read the page are left out.
- The station opens the media address itself and never gets your sign-in or cookies.
- The station refuses addresses on your home network unless the household [allows the name](../reference/core/share.md#any-other-web-address). This does not affect `immich:` and `plex:`, which use the station's own connection.

## Mappings to copy

Put your own address in place of the example one.

**Immich**, through your station's own connection to it. A photo on an Immich the station is not connected to is not offered.

```yaml
site: photos.example.net/*photos/{id}
play: immich:{id}
```

**Plex**, through your station's own connection to it. Open any film in Plex and copy your server's id from the address, in place of `SERVER`. An item on another server is then not mistaken for yours.

```yaml
site: app.plex.tv/desktop/#!/server/SERVER/details?key=%2Flibrary%2Fmetadata%2F{id}*
play: plex:{id}
```

**Jellyfin**, straight from the server. The station must be able to open the file without signing in.

```yaml
site: jellyfin.example.net/web/*#/details?id={id}*
play: url:https://jellyfin.example.net/Videos/{id}/stream?static=true
cover: https://jellyfin.example.net/Items/{id}/Images/Primary
```

**A page with a video.** The video must open without signing in.

```yaml
site: videos.example.org/watch/*
read:
  file:
    - video @src
    - video source @src
    - audio @src
  name:
    - meta[property="og:title"] @content
    - h1
  cover:
    - meta[property="og:image"] @content
    - video @poster
play: url:{file}
title: "{name}"
cover: "{cover}"
```
