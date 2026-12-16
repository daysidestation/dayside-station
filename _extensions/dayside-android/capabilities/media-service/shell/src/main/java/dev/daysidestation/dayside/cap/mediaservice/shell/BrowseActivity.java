package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.util.Log;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;

import dev.daysidestation.dayside.shellkit.AdaptiveGrid;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Radius;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.MaxWidthFrame;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lookup and browse (ops:docs/superpowers/specs/2026-11-26-phone-lookup-and-browse.md): one
 * screen in three modes. Search (grouped results, recent searches), the library's first
 * level, and a level of the library. A level of one thing (an album, a playlist, a station,
 * an artist, an author, a book, a series) is a detail page, chosen by its kind (MediaKind):
 * a header with one primary circular button, at most four secondary icon buttons and a ⋮
 * overflow beside the cover; an author's or artist's page is about the person (portrait, facts, summary).
 * Row second lines never repeat the page (RowLine). A detail page opened from a list pages
 * left and right through that list (Neighbours); Back returns to the list scrolled to the
 * entry shown. The name is in the top bar next to Back; the page takes its colours from its
 * cover (DetailLook). An album's tracks and a book's parts are one compact numbered line
 * each; a row's menu is its long-press. The mini player (shell-kit MiniPlayer) is at the
 * bottom of every level.
 * Lookup, not discovery: nothing is proposed. Every list is drawn from its last answer at
 * once and replaced in place; rows have a fixed height, so nothing jumps. Offline it shows
 * what is on this phone and says so. Not exported.
 */
public final class BrowseActivity extends Activity {
    static final String TAG = "Dayside-Media";
    static final String MODE_SEARCH = "search", MODE_LIBRARY = "library";
    static final String EXTRA_NEIGHBOURS = "neighbours", EXTRA_INDEX = "index", EXTRA_PAGES_IN = "pagesIn", EXTRA_SHOWN = "shownId";
    /** A film's or an episode's page opened for Play on… (Continue watching's sheet): the screen picker is up at once. */
    static final String EXTRA_PLAY_ON = "playOn";
    /**
     * Browse scoped to a device (Now playing's header search, DeviceSurface): its id and name. A tap that plays
     * opens Now playing on that device with the item starting there; pages opened from here keep the scope.
     */
    static final String EXTRA_ON = "browse.on", EXTRA_ON_NAME = "browse.onName";
    /** A video page's watch state from its row (VideoHeader.watched / resumeSec), and the result extras that carry a mark back to the level. */
    static final String EXTRA_ROW_WATCHED = "rowWatched", EXTRA_ROW_RESUME = "rowResumeSec", EXTRA_MARKED_ID = "markedId", EXTRA_MARKED = "marked";
    /** The day a watched video row was watched ("2026-12-03", the household's history), for its page's "Watched Dec 3". */
    static final String EXTRA_ROW_WATCHED_AT = "rowWatchedAt";
    /**
     * A page opened from a Continue card (phone 369, 2026-12-11): its play button comes armed. What it resumes
     * (the play node, its content id, the words "Resume 70" and "1 min left", its text kind) and where (the
     * device the item was left on, else "local": this phone). The widgets' Play tab sets them by name.
     */
    static final String EXTRA_ARM_ID = "arm.id", EXTRA_ARM_CONTENT = "arm.content", EXTRA_ARM_HEAD = "arm.head", EXTRA_ARM_TIME = "arm.time",
            EXTRA_ARM_TEXT_KIND = "arm.textKind", EXTRA_ARM_TARGET = "arm.target", EXTRA_ARM_TARGET_NAME = "arm.targetName";
    private static final int REQ_DETAIL = 41;
    private static final String PREFS = "dayside.browse";
    /** A covered row: M3's two-line list item with a 56 dp cover. */
    private static final int ROW_DP = 72;
    /** A covered row's cover. */
    private static final int ROW_COVER_DP = 56;
    /** A list of covered rows: as many columns as fit at 320 dp (one on a phone), at most three (the home's list grid). */
    private static final int ROW_MIN_DP = 320, ROW_MAX_COLUMNS = 3;
    private static final long WAIT_MS = 12_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    // One executor per purpose: a 45 s screen command or a slow level never holds up a search.
    /** Levels, More, a book's progress and Mark finished. */
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Searches: a queued search the person has typed past is skipped, not run. */
    private final ExecutorService searchIo = Executors.newSingleThreadExecutor();
    /** Letting a search go (lookup-cancel): never queued behind the search it ends. */
    private final ExecutorService cancelIo = Executors.newSingleThreadExecutor();
    /** The search the payload is still reading from home (0: none). */
    private volatile int liveSearchId;
    /** How long one ask for a streamed search's next state waits for a change. */
    private static final long SEARCH_POLL_MS = 2_000;
    /** A pause in typing this long asks home (the old answer's connection is dropped on the next keystroke). */
    static final long SEARCH_DEBOUNCE_MS = 150;
    /** Screens: the Play on list and the screen commands. */
    private final ExecutorService screenIo = Executors.newSingleThreadExecutor();
    /** A search text row's book (a volume's level) and Copy's text: never queued behind a search on io. */
    private final ExecutorService textIo = Executors.newSingleThreadExecutor();
    /** A volume's level of the text library (its books), by volume, for a chapter's book (TextRows.bookIn). */
    private final java.util.Map<String, JSONObject> volumeLevels = new java.util.HashMap<>();
    /** The neighbours' pages, fetched ahead so a swipe lands on a drawn page. */
    private final ExecutorService prefetchIo = Executors.newSingleThreadExecutor();
    private final ExecutorService covers = Executors.newFixedThreadPool(2);
    private final PayloadMedia media = new PayloadMedia();
    private DaysideTheme t;
    private LinearLayout column, headerBox;
    /** The rows: a grid of list items (columns by the room it has), one column for a page of numbered parts. */
    private AdaptiveGrid results;
    private TextView status;
    private String mode, parent, kind, title, subtitle, art, group;
    /** The device this Browse plays on (EXTRA_ON), "" for this phone. */
    private String onTarget = "", onTargetName = "";
    /** The shelf of the player search plays on (null until shown). */
    private DeviceShelf shelf;
    private final List<JSONObject> rows = new ArrayList<>();
    /** What this page's rows are called, and what their rows are (LevelWords: a shelf's levels, carried down). */
    private JSONArray ownWords, rowWords;
    private final List<View> rowViews = new ArrayList<>();
    /** Search: each group's rows, for paging a page opened from one through the rest of its group. */
    private final java.util.Map<String, List<JSONObject>> searchGroups = new java.util.HashMap<>();
    private TextView progressLine, barTitle;
    /** A detail page's root: its background is the cover's gradient (DetailLook). */
    private LinearLayout page;
    /** "13 tracks · 1 h 3 min" over the list, with its hairline (DetailLook.countLine). */
    private TextView countLine;
    private View countRule;
    /** The header cover's colour (CoverColor), and the cover it came from. */
    private int coverAccent = dev.daysidestation.dayside.shellkit.CoverColor.NONE;
    private String accentUrl = "";
    /** A book's parts' places from home ({id: {playhead, duration, finished}}), for the sheet's header. */
    private JSONObject partPlaces;
    /** The title playing on this phone as the rows were drawn: a change redraws the rows. */
    private String playingShown = "";
    private ScrollView scroller;
    /** A long level's A–Z index on the list's right edge, and the big letter beside it while it is dragged. */
    private LetterRail rail;
    /** A songbook's number rail, in the A–Z rail's place (NumberIndex). */
    private NumberRail numberRail;
    /** Where each of the number rail's songs is among the rows. */
    private int[] numberRows = new int[0];
    private TextView railBubble;
    /** Whether the rail covers the whole level (it reads in title order and is not all loaded), or only the rows loaded. */
    private boolean railWhole;
    /** The title place of the first row loaded (a letter jumped to reads the level from there), and the letter it was read for. */
    private int windowStart;
    private char windowLetter;
    /** A letter waiting for the finger to rest on it before the payload is asked where it starts. */
    private int railPending = -1;
    private final Runnable railSeek = () -> { if (railPending >= 0) seekLetter(LetterIndex.LETTERS.charAt(railPending)); };
    /** The line every row of this level has (RowLine.same): left out of each row. */
    private String sameLine = "";
    /** Over the list's top edge: a browse level's status words as a pill (browseLevel). */
    private android.widget.FrameLayout statusSlot;
    /** How this browse level lays out its rows (LevelShape); plain rows until its rows are known. */
    private LevelShape.Shape shape = LevelShape.Shape.ROWS;
    /**
     * A season's or a show's page (2026-12-11): the header (poster, title, facts, description, the split
     * button) is a fixed panel over the list, and only the list scrolls, in {@link #scroller}. Capped at
     * 60 % of the screen, so an opened description scrolls inside it rather than push the list off.
     */
    private ScrollView panel;
    private LinearLayout panelColumn;
    /** Under the panel, full width: the season's progress line and the 1 dp edge (listHeader). */
    private LinearLayout panelFoot;
    private volatile int generation;
    /** The level's rows, kept by id: a refreshed answer updates them in place (no blink, no lost press). */
    private dev.daysidestation.dayside.shellkit.KeyedRows<JSONObject> keyed;
    private ListenableFuture<MediaController> pending;
    private MediaController controller;
    private final dev.daysidestation.dayside.shellkit.TapGuard playGuard = new dev.daysidestation.dayside.shellkit.TapGuard();
    private dev.daysidestation.dayside.shellkit.MiniPlayer mini;
    /** The person's header answer (About), or null until it arrives. */
    private JSONObject about;
    /** Home answered the about request (or could not): the header's reserved places can close. */
    private boolean aboutAnswered;
    /** A film's or episode's watch state from the row it was opened from (the list route's fields); the page's own until home's about says otherwise. */
    private boolean rowWatched;
    private long rowResumeSec;
    private String rowWatchedAt = "";
    /** Set once the person marks this page's item: the level it came from is told on the way back. */
    private boolean markedHere;
    private Neighbours neighbours = Neighbours.NONE;
    private GestureDetector swipe;

    /** A season page that stands for its show (OneSeason): titled by the show, its own title for its words. */
    private boolean onlySeason;
    private String seasonOwnTitle = "";

    /**
     * Opens a season's page (Now playing's context line). {@code only}: the show has this one season, so the page is
     * titled by the show and stands for it (OneSeason). {@code device} non-empty: scoped to that screen.
     */
    static void openSeason(Context c, String seasonPage, String showTitle, String seasonTitle, boolean only, String device, String deviceName) {
        Intent i = new Intent(c, BrowseActivity.class).putExtra("mode", "level").putExtra("parent", seasonPage).putExtra("kind", "season")
                .putExtra("title", OneSeason.title(only, showTitle, seasonTitle)).putExtra("subtitle", only ? "" : nz(showTitle)).putExtra("art", "")
                .putExtra(OneSeason.EXTRA, only).putExtra(OneSeason.EXTRA_SEASON_TITLE, nz(seasonTitle));
        if (device != null && !device.isEmpty()) i.putExtra(EXTRA_ON, device).putExtra(EXTRA_ON_NAME, deviceName == null ? device : deviceName);
        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /**
     * This show's page gives way to its one season (OneSeason): the season opens with everything this page was opened
     * with (its device scope, a Continue card's arming, where it came from), titled by the show; this page goes
     * without a transition and its result is forwarded, so Back from the season lands where the show was opened from.
     */
    private void insteadSeason(String seasonPage, String seasonTitle, String seasonArt, String why) {
        Intent i = new Intent(getIntent());
        i.putExtra("parent", seasonPage).putExtra("kind", "season").putExtra("title", title).putExtra("subtitle", "")
                .putExtra(OneSeason.EXTRA, true).putExtra(OneSeason.EXTRA_SEASON_TITLE, nz(seasonTitle));
        i.removeExtra(EXTRA_ROW_COUNT);
        i.removeExtra(EXTRA_NEIGHBOURS);
        i.removeExtra(EXTRA_INDEX);
        if (art.isEmpty() && !nz(seasonArt).isEmpty()) i.putExtra("art", seasonArt);
        if (getCallingActivity() != null) i.addFlags(Intent.FLAG_ACTIVITY_FORWARD_RESULT);
        Log.i(TAG, "browse.one-season show=" + parent + " season=" + seasonPage + " why=" + why);
        UiTelemetry.event("Browse", "browse.one-season", new JSONObject(java.util.Map.of("show", nz(parent), "season", seasonPage, "why", why)));
        super.startActivityForResult(i, -1, null);
        finish();
        overridePendingTransition(0, 0);
    }

    /** Opens the search, the library, or one level of it. */
    static void open(Context c, String mode, String parent, String kind, String title, String subtitle, String art) {
        open(c, mode, parent, kind, title, subtitle, art, null);
    }

    /** A level that pages through {@code pagesIn}'s children (Now playing's album line: the artist's albums). */
    static void open(Context c, String mode, String parent, String kind, String title, String subtitle, String art, String pagesIn) {
        Intent i = new Intent(c, BrowseActivity.class).putExtra("mode", mode).putExtra("parent", parent)
                .putExtra("kind", kind).putExtra("title", title).putExtra("subtitle", subtitle).putExtra("art", art);
        if (pagesIn != null) i.putExtra(EXTRA_PAGES_IN, pagesIn);
        if (c instanceof BrowseActivity && ((BrowseActivity) c).parent != null) i.putExtra(EXTRA_FROM_PAGE, ((BrowseActivity) c).parent);
        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /** A level scoped to a device (Now playing's View season / View show): its Play and Shuffle play on {@code device}. */
    static void openOn(Context c, String parent, String kind, String title, String subtitle, String device, String name) {
        Intent i = new Intent(c, BrowseActivity.class).putExtra("mode", "level").putExtra("parent", parent)
                .putExtra("kind", kind).putExtra("title", title).putExtra("subtitle", subtitle).putExtra("art", "")
                .putExtra(EXTRA_ON, device).putExtra(EXTRA_ON_NAME, name);
        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /** Search, opened with words already in the field and one group shown first (Now playing's album or artist). */
    static void search(Context c, String query, String group) {
        Intent i = new Intent(c, BrowseActivity.class).putExtra("mode", MODE_SEARCH).putExtra("query", query).putExtra("group", group);
        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /** Search scoped to a device: a result tapped plays on {@code device} (Now playing's header search). */
    static void searchOn(Context c, String device, String name) {
        Intent i = new Intent(c, BrowseActivity.class).putExtra("mode", MODE_SEARCH).putExtra("query", "")
                .putExtra(EXTRA_ON, device).putExtra(EXTRA_ON_NAME, name);
        if (!(c instanceof Activity)) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /** A page opened from a scoped Browse is scoped too: every start goes through here (startActivity included). */
    @Override public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        if (intent != null && !onTarget.isEmpty() && !intent.hasExtra(EXTRA_ON) && intent.getComponent() != null
                && BrowseActivity.class.getName().equals(intent.getComponent().getClassName())) {
            intent.putExtra(EXTRA_ON, onTarget).putExtra(EXTRA_ON_NAME, onTargetName);
        }
        super.startActivityForResult(intent, requestCode, options);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (field != null) out.putString("typed", field.getText().toString());
        if (shelfRoot != null && parent != null) out.putString("panel", parent);
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        dev.daysidestation.dayside.shellkit.ShellStart.ensure(this);
        t = DaysideTheme.of(this);
        Intent in = getIntent();
        mode = in.getStringExtra("mode");
        parent = in.getStringExtra("parent");
        // A shelf in panels opens on the panel last shown (ShelfPanels); the page restores the one it showed.
        shelfRoot = ShelfPanels.root(parent);
        if (shelfRoot != null) {
            String shown = saved == null ? null : saved.getString("panel");
            parent = ShelfPanels.opening(parent, shown != null ? shown : prefs().getString(ShelfPanels.rememberKey(shelfRoot), null));
        }
        // A canon text's page shows the edition this phone chose for its volume (TextEdition), unless its id names one.
        if ("level".equals(mode)) parent = TextEdition.opening(this, parent);
        kind = MediaKind.normal(nz(in.getStringExtra("kind")));
        ownWords = LevelWords.of(this, parent);
        rowWords = LevelWords.tail(ownWords);
        title = nz(in.getStringExtra("title"));
        subtitle = nz(in.getStringExtra("subtitle"));
        art = nz(in.getStringExtra("art"));
        group = nz(in.getStringExtra("group"));
        onTarget = nz(in.getStringExtra(EXTRA_ON));
        onTargetName = nz(in.getStringExtra(EXTRA_ON_NAME));
        if (onTargetName.isEmpty()) onTargetName = onTarget;
        rowWatched = in.getBooleanExtra(EXTRA_ROW_WATCHED, false);
        rowResumeSec = in.getLongExtra(EXTRA_ROW_RESUME, 0);
        rowCount = in.getIntExtra(EXTRA_ROW_COUNT, 0);
        rowWatchedAt = nz(in.getStringExtra(EXTRA_ROW_WATCHED_AT));
        if (mode == null) mode = parent == null ? MODE_LIBRARY : "level";
        onlySeason = in.getBooleanExtra(OneSeason.EXTRA, false);
        seasonOwnTitle = nz(in.getStringExtra(OneSeason.EXTRA_SEASON_TITLE));
        knownShow();
        // A show already known to have one season: straight to it, before this page draws anything (OneSeason).
        if ("level".equals(mode) && "show".equals(MediaKind.normal(kind)) && parent != null) {
            String season = OneSeason.kept(prefs().getString(OneSeason.KEY + parent, null), System.currentTimeMillis());
            if (!season.isEmpty()) { insteadSeason(season, "", "", "kept"); return; }
        }
        armId = nz(in.getStringExtra(EXTRA_ARM_ID));
        armContent = nz(in.getStringExtra(EXTRA_ARM_CONTENT));
        armHead = nz(in.getStringExtra(EXTRA_ARM_HEAD));
        armTime = nz(in.getStringExtra(EXTRA_ARM_TIME));
        armTextKind = nz(in.getStringExtra(EXTRA_ARM_TEXT_KIND));
        armParent = armId.isEmpty() ? "" : nz(parent);
        if (!armId.isEmpty() && onTarget.isEmpty()) {
            // The chip starts on the device the item was left on (this phone when the card named none).
            String to = nz(in.getStringExtra(EXTRA_ARM_TARGET));
            List<TargetPicker.Target> known = cachedTargets();
            pickedHere = PlayButton.armedPick(to, nz(in.getStringExtra(EXTRA_ARM_TARGET_NAME)),
                    TargetPicker.shortNameOf(known, to), TargetPicker.prepositionOf(known, to));
        }
        neighbours = Neighbours.parse(in.getStringExtra(EXTRA_NEIGHBOURS), in.getIntExtra(EXTRA_INDEX, -1));
        if (getActionBar() != null) {
            getActionBar().setDisplayHomeAsUpEnabled(!(video() && detail()));
            if (video() && detail()) {
                // A film's, an episode's, a season's or a show's page (ItemPage): the bar is Back, the course muted, and ⋮ at its end;
                // the title is the page's own, in full, under the artwork.
                // Back and the words beside it are one target (the bar's own Up is off): itemBar.
                getActionBar().setDisplayShowTitleEnabled(false);
                getActionBar().setDisplayShowCustomEnabled(true);
                getActionBar().setCustomView(itemBar(), new android.app.ActionBar.LayoutParams(-1, -1));
                android.view.ViewParent barParent = getActionBar().getCustomView().getParent();
                if (barParent instanceof android.widget.Toolbar) ((android.widget.Toolbar) barParent).setContentInsetsRelative(0, 0);
            } else if (detail()) {
                // A detail page: its name is in the bar next to Back, always (2026-11-27, as Plexamp).
                barTitle = t.text(this, title, Type.TITLE, t.ink, true);
                barTitle.setSingleLine(true);
                barTitle.setEllipsize(TextUtils.TruncateAt.END);
                getActionBar().setDisplayShowTitleEnabled(false);
                getActionBar().setDisplayShowCustomEnabled(true);
                getActionBar().setCustomView(barTitle);
            }
        }
        setTitle(MODE_SEARCH.equals(mode) ? "Search" : MODE_LIBRARY.equals(mode) ? "Library" : title.isEmpty() ? "Library" : title);

        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(t.background);
        // A rotation keeps what was typed (audit: the text was lost).
        String typed = saved != null && saved.containsKey("typed") ? nz(saved.getString("typed")) : nz(in.getStringExtra("query"));
        if (MODE_SEARCH.equals(mode)) {
            View header = searchHeader(searchField(typed));
            if (getActionBar() != null) {
                // The field is the bar itself, next to Back (Material 3's open search, 2026-12-01):
                // no "Search" title over a second row with the field in it.
                getActionBar().setDisplayShowTitleEnabled(false);
                getActionBar().setDisplayShowCustomEnabled(true);
                getActionBar().setCustomView(header, new android.app.ActionBar.LayoutParams(-1, -1));
            } else {
                page.addView(searchBar(header));
            }
        }
        scroller = new ScrollView(this);
        column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        // A video page's picture starts straight under the bar (ItemPage).
        column.setPadding(0, video() && detail() ? 0 : dp(Space.S), 0, dp(Space.XL));
        // The window class's side margins; a detail page reads as one column (720 dp), a list
        // page grows to the page's widest (1440 dp), centred past it.
        scroller.addView(MaxWidthFrame.centred(this, column, pageMaxDp()));
        // A scroll at rest warms what came into view (warmInView).
        scroller.setOnScrollChangeListener((v, x, y, ox, oy) -> { focusScrolled(y, oy); warmWhenStill(); nextPageIfNear(); collapseTitle(); if (y < oy) earlierPageIfNear(y); });
        holdUntilPositioned();
        panelColumn = new LinearLayout(this);
        panelColumn.setOrientation(LinearLayout.VERTICAL);
        panel = new ScrollView(this) {
            @Override protected void onMeasure(int w, int h) {
                int max = Math.round(getResources().getDisplayMetrics().heightPixels * 0.6f);
                super.onMeasure(w, View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST));
            }
        };
        panel.setVerticalScrollBarEnabled(false);
        panel.setOnScrollChangeListener((v, x, y, ox, oy) -> collapseTitle());
        panel.addView(MaxWidthFrame.centred(this, panelColumn, pageMaxDp()));
        panel.setVisibility(View.GONE);
        page.addView(panel, new LinearLayout.LayoutParams(-1, -2));
        panelFoot = new LinearLayout(this);
        panelFoot.setOrientation(LinearLayout.VERTICAL);
        panelFoot.setVisibility(View.GONE);
        page.addView(panelFoot, new LinearLayout.LayoutParams(-1, -2));
        // A shelf's panels (Collections 188 · Movies 3652 · Genres 35 · Decades 14): tabs under the bar, fixed over the list.
        panelTabs = new android.widget.HorizontalScrollView(this);
        panelTabs.setHorizontalScrollBarEnabled(false);
        panelTabs.setFillViewport(true);
        panelStrip = new LinearLayout(this);
        panelStrip.setOrientation(LinearLayout.HORIZONTAL);
        panelStrip.setPaddingRelative(dp(Space.S), 0, dp(Space.S), 0);
        panelTabs.addView(panelStrip, new android.widget.FrameLayout.LayoutParams(-2, dp(48)));
        panelTabs.setVisibility(View.GONE);
        page.addView(panelTabs, new LinearLayout.LayoutParams(-1, dp(48)));
        panelRule = new View(this);
        panelRule.setBackgroundColor(t.outline);
        panelRule.setVisibility(View.GONE);
        page.addView(panelRule, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1) / 2)));
        // The list and what floats over it: a browse level's status words (they take no room, so the rows
        // never move when words come or go).
        android.widget.FrameLayout listFrame = new android.widget.FrameLayout(this);
        listFrame.addView(scroller, new android.widget.FrameLayout.LayoutParams(-1, -1));
        statusSlot = new android.widget.FrameLayout(this);
        android.widget.FrameLayout.LayoutParams slotLp = new android.widget.FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        slotLp.topMargin = dp(Space.S);
        listFrame.addView(statusSlot, slotLp);
        rail = new LetterRail(this, t.ink, t.inkMuted);
        rail.setVisibility(View.GONE);
        rail.listener(this::onRailLetter);
        UiTelemetry.tag(rail, "browse.az");
        listFrame.addView(rail, new android.widget.FrameLayout.LayoutParams(dp(24), -1, Gravity.END));
        numberRail = new NumberRail(this, t.ink, t.inkMuted);
        numberRail.setVisibility(View.GONE);
        numberRail.listener(this::onRailNumber);
        UiTelemetry.tag(numberRail, "browse.numbers");
        listFrame.addView(numberRail, new android.widget.FrameLayout.LayoutParams(dp(32), -1, Gravity.END));
        railBubble = t.text(this, "", Type.TITLE, t.onPrimary, true);
        railBubble.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 32);
        railBubble.setGravity(Gravity.CENTER);
        railBubble.setBackground(DaysideTheme.round(t.primary, dp(32)));
        railBubble.setElevation(dp(4));
        railBubble.setVisibility(View.GONE);
        railBubble.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        android.widget.FrameLayout.LayoutParams bubbleLp = new android.widget.FrameLayout.LayoutParams(dp(64), dp(64), Gravity.END | Gravity.TOP);
        bubbleLp.setMarginEnd(dp(40));
        listFrame.addView(railBubble, bubbleLp);
        page.addView(listFrame, new LinearLayout.LayoutParams(-1, 0, 1));
        // The mini player: its list ends above it, so the last row is never under it.
        mini = dev.daysidestation.dayside.shellkit.MiniPlayer.attach(this, "Browse");
        page.addView(mini.view(), new LinearLayout.LayoutParams(-1, -2));
        setContentView(page);
        // The mini bars at the foot of the page stay above the navigation bar (phone 389).
        dev.daysidestation.dayside.shellkit.NavClearance.apply(page, page.getPaddingBottom());
        swipe = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onFling(MotionEvent a, MotionEvent b, float vx, float vy) {
                if (a == null || b == null || (!neighbours.pages() && !panelsShown())) return false;
                float dx = b.getX() - a.getX(), dy = b.getY() - a.getY();
                if (Math.abs(dx) < dp(64) || Math.abs(dx) < Math.abs(dy) * 1.6f) return false;
                if (panelsShown()) {
                    // A shelf's panels: the next or the previous tab; past either end the swipe is nothing.
                    int to = ShelfPanels.step(panels, ShelfPanels.indexOf(panels, parent), dx < 0 ? 1 : -1);
                    if (to < 0) return false;
                    showPanel(to, dx < 0 ? 1 : -1, "swipe");
                    return true;
                }
                page(dx < 0 ? 1 : -1);
                return true;
            }
        });

        buildPage();
        UiTelemetry.event("Browse", "browse.view", new JSONObject(java.util.Map.of("kind", "level".equals(mode) ? kind : mode)));
        Log.i(TAG, "browse open " + mode + " " + kind);

        if (MODE_SEARCH.equals(mode)) {
            String q = typed;
            if (q.isEmpty()) showRecent(); else runSearch(q);
        } else {
            startLevel();
            if (saved == null && in.getBooleanExtra(EXTRA_PLAY_ON, false) && videoLeafPage()) {
                in.removeExtra(EXTRA_PLAY_ON);
                main.post(() -> { if (!isFinishing()) playOn(self(), title, subtitle, art); });
            }
            String pagesIn = in.getStringExtra(EXTRA_PAGES_IN);
            if (!neighbours.pages() && pagesIn != null && detail()) loadNeighboursFrom(pagesIn);
        }
    }

    private boolean started;

    @Override protected void onStart() {
        super.onStart();
        mini.start();
        // The row that plays shows the playing glyph: redrawn as the item changes.
        playingShown = playingTitle();
        dev.daysidestation.dayside.shellkit.NowPlayingNote.listen(playingChanged);
        dev.daysidestation.dayside.shellkit.LiveDownloads.listen(liveKeep);
        if (started && !rows.isEmpty()) redrawRows();
        // Back from Now playing or On this phone: the book's progress and Keep's state are read again.
        if (started && detail()) fillHeader();
        started = true;
        keepShown = keepState();
        watchNetwork();
        // onStop dropped the timer; a retry still waiting on it is posted again (it waits out what is left).
        if (MODE_SEARCH.equals(mode) && field != null && retry.waiting(field.getText().toString().trim()) == SearchRetry.Waiting.TIMER) {
            retryText = field.getText().toString().trim();
            main.post(retryTimer);
        }
        main.removeCallbacks(keepWatch);
        if (detail()) main.postDelayed(keepWatch, KEEP_WATCH_MS);
    }

    /** How often an open page re-reads its keep (a Keep, a removal or an automatic keep made elsewhere). */
    private static final long KEEP_WATCH_MS = 2000;
    /** The keep state the header was drawn with. */
    private String keepShown = "";

    /**
     * The page's keep as the header shows it: the kept entry (state, auto or not) and the
     * collection's line. A change (Keep on a book kept automatically, a download landing)
     * redraws the header in place, so it never says "Kept automatically" after a Keep.
     */
    private String keepState() {
        if (!detail() || parent == null) return "";
        String cid = contentIdOf(parent);
        JSONObject k = KeepLabels.holding(dev.daysidestation.dayside.shellkit.KeptIndex.read(getFilesDir()), cid);
        return (k == null ? "-" : k.optString("state") + "|" + k.optBoolean("auto")) + "|" + KeepLabels.collectionLine(this, cid);
    }

    /**
     * The keep's live bytes arrive once a second (LiveDownloads): only the keep button's words
     * follow them here (no disk read); the header is re-read on the keepWatch cadence.
     */
    private ImageButton keepButton;
    private JSONObject keptHeld;
    private final Runnable liveKeep = () -> {
        if (isFinishing() || isDestroyed() || keepButton == null || keptHeld == null) return;
        keepButton.setContentDescription(dev.daysidestation.dayside.shellkit.KeptIndex.describeNow(keptHeld));
    };
    private final Runnable keepWatch = new Runnable() {
        @Override public void run() {
            if (isFinishing() || isDestroyed()) return;
            String now = keepState();
            if (!now.equals(keepShown)) {
                keepShown = now;
                fillHeader();
            }
            main.postDelayed(this, KEEP_WATCH_MS);
        }
    };

    @Override protected void onStop() {
        main.removeCallbacks(keepWatch);
        unwatchNetwork();
        main.removeCallbacks(retryTimer);
        dev.daysidestation.dayside.shellkit.NowPlayingNote.unlisten(playingChanged);
        dev.daysidestation.dayside.shellkit.LiveDownloads.unlisten(liveKeep);
        mini.stop();
        super.onStop();
    }

    @Override protected void onDestroy() {
        super.onDestroy();
        if (guardOff != null) { guardOff.run(); guardOff = null; }
        main.removeCallbacks(retryTimer);
        main.removeCallbacks(warmSoon);
        if (mini != null) mini.release();   // null: the page gave way to its one season in onCreate (OneSeason)
        io.shutdownNow();
        shelfArt.shutdownNow();
        searchIo.shutdownNow();
        letSearchGo();
        cancelIo.shutdown();
        screenIo.shutdownNow();
        textIo.shutdownNow();
        prefetchIo.shutdownNow();
        covers.shutdownNow();
        if (pending != null) MediaController.releaseFuture(pending);
        else if (controller != null) controller.release();
        pending = null;
        controller = null;
    }

    /** A level that can be searched in place (LevelSearch): a shelf, a library, a songbook. */
    private boolean levelSearchable() { return (browseLevel() || songbook()) && !(video() && detail()); }

    /** Whether the bar is the level's search field now (the search icon was tapped). */
    private boolean barSearching;

    /** The bar's search icon: tapped, the bar itself becomes the level's search field (as the Search page's is). */
    @Override public boolean onCreateOptionsMenu(android.view.Menu menu) {
        if (barSearching) return super.onCreateOptionsMenu(menu);
        boolean any = false;
        if (editionsOffer != null) {
            // A canon text's edition switch (spec 2026-12-15): the edition shown, in the bar; a tap lists the others.
            MenuItem e = menu.add(0, MENU_EDITION, 0, editionShort());
            e.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS | MenuItem.SHOW_AS_ACTION_WITH_TEXT);
            any = true;
        }
        if (levelSearchable()) {
            MenuItem s = menu.add(0, R.id.dayside_browse_level_search, 1, songbook() ? "Find a hymn" : "Search " + (title.isEmpty() ? "here" : title));
            s.setIcon(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search);
            if (s.getIcon() != null) s.getIcon().mutate().setTint(t.ink);
            s.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
            any = true;
        }
        return any || super.onCreateOptionsMenu(menu);
    }

    private static final int MENU_EDITION = android.view.Menu.FIRST + 40;
    /** A canon level's edition switch as the payload answered it ({edition, scope, editions}), or null. */
    private JSONObject editionsOffer;

    /** The edition shown, as the bar says it: its id in capitals ("ESV", "KJVF"), short enough for the bar. */
    private String editionShort() {
        String id = editionsOffer == null ? "" : editionsOffer.optString("edition", "");
        return id.toUpperCase(java.util.Locale.ROOT);
    }

    /** The editions this volume is held in, the shown one checked; a choice is kept for the volume and the page shows it. */
    private void chooseEdition() {
        if (editionsOffer == null) return;
        JSONArray all = editionsOffer.optJSONArray("editions");
        if (all == null || all.length() < 2) return;
        String shown = editionsOffer.optString("edition", "");
        final String scope = editionsOffer.optString("scope", "");
        String[] names = new String[all.length()];
        int checked = -1;
        for (int i = 0; i < all.length(); i++) {
            JSONObject e = all.optJSONObject(i);
            names[i] = e.optString("title", e.optString("id")) + (e.optBoolean("textOnly") ? " · text only" : "");
            if (shown.equals(e.optString("id"))) checked = i;
        }
        action("edition_open");
        new android.app.AlertDialog.Builder(this)
                .setTitle("Edition")
                .setSingleChoiceItems(names, checked, (d, which) -> {
                    d.dismiss();
                    String chosen = all.optJSONObject(which).optString("id");
                    if (chosen.equals(shown)) return;
                    TextEdition.put(this, scope, chosen);
                    action("edition", chosen);
                    String next = "c:" + TextEdition.with(contentIdOf(parent), chosen);
                    open(this, "level", next, kind, title, subtitle, art);
                    overridePendingTransition(0, 0);
                    super.finish();
                    overridePendingTransition(0, 0);
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    @Override public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == R.id.dayside_browse_level_search) { openBarSearch(); return true; }
        if (item.getItemId() == MENU_EDITION) { chooseEdition(); return true; }
        if (item.getItemId() == android.R.id.home) {
            if (barSearching) { closeBarSearch(); return true; }
            finish();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    /** The bar becomes the search field, the keyboard up; the list stays under it until something is typed. */
    private void openBarSearch() {
        if (getActionBar() == null || barSearching) return;
        barSearching = true;
        EditText f = (EditText) levelField();
        f.setBackground(null);
        f.setPadding(0, dp(Space.S), dp(Space.M), dp(Space.S));
        f.setCompoundDrawablesRelative(null, null, null, null);
        getActionBar().setDisplayShowTitleEnabled(false);
        getActionBar().setDisplayShowCustomEnabled(true);
        getActionBar().setCustomView(f, new android.app.ActionBar.LayoutParams(-1, -2));
        invalidateOptionsMenu();
        f.requestFocus();
        android.view.inputmethod.InputMethodManager im = getSystemService(android.view.inputmethod.InputMethodManager.class);
        if (im != null) f.post(() -> im.showSoftInput(f, 0));
        UiTelemetry.event("Browse", "browse.level_search_open", new JSONObject());
    }

    /** System Back while the bar is a search field closes the search first, as the bar's own Back does. */
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (barSearching) { closeBarSearch(); return; }
        super.onBackPressed();
    }

    /** Back from the bar's search: the field empties, the level is as it was, the bar has its title again. */
    private void closeBarSearch() {
        if (!barSearching) return;
        barSearching = false;
        EditText f = (EditText) levelField;
        main.removeCallbacks(levelSearchNow);
        if (f != null) {
            android.view.inputmethod.InputMethodManager im = getSystemService(android.view.inputmethod.InputMethodManager.class);
            if (im != null) im.hideSoftInputFromWindow(f.getWindowToken(), 0);
            f.setText("");
        }
        endSearch();
        if (getActionBar() != null) {
            if (barTitle != null) getActionBar().setCustomView(barTitle);
            else { getActionBar().setDisplayShowCustomEnabled(false); getActionBar().setDisplayShowTitleEnabled(true); }
        }
        invalidateOptionsMenu();
    }

    /** Back from a paged detail page: the list it came from is scrolled to the entry shown now. */
    @Override public void finish() {
        Intent result = null;
        if (neighbours.pages() && neighbours.current() != null) result = new Intent().putExtra(EXTRA_SHOWN, neighbours.current().id);
        // A film or episode marked on its page: the level it came from shows the check without asking home again.
        if (markedHere && videoLeafPage()) {
            if (result == null) result = new Intent();
            result.putExtra(EXTRA_MARKED_ID, contentIdOf(parent)).putExtra(EXTRA_MARKED, rowWatched).putExtra(EXTRA_ROW_RESUME, rowResumeSec);
        }
        if (result != null) setResult(RESULT_OK, result);
        super.finish();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != REQ_DETAIL || result != RESULT_OK || data == null) return;
        String markedId = data.getStringExtra(EXTRA_MARKED_ID);
        if (markedId != null) videoMarked(java.util.Collections.singletonList(markedId), data.getBooleanExtra(EXTRA_MARKED, false), data.getLongExtra(EXTRA_ROW_RESUME, 0));
        String shown = data.getStringExtra(EXTRA_SHOWN);
        if (shown == null) return;
        for (int i = 0; i < results.getChildCount(); i++) {
            View v = results.getChildAt(i);
            if (shown.equals(v.getTag(R.id.dayside_browse_row_id))) {
                final View row = v;
                scroller.post(() -> scroller.scrollTo(0, Math.max(0, results.getTop() + row.getTop() - dp(64))));
                return;
            }
        }
    }

    /** Horizontal swipes page a detail page; everything else scrolls as usual. */
    // ── the frame: where each part of a detail page is (browse.frame), and any move nobody asked for ──

    /** The page's parts by name, in page order, for the frame log; refilled with each header. */
    private final java.util.LinkedHashMap<String, View> frameParts = new java.util.LinkedHashMap<>();
    /** Each part's top and height (dp) when first drawn: a later change without a touch is a layout shift. */
    private final java.util.HashMap<String, int[]> frameSeen = new java.util.HashMap<>();
    /** 0 before the first draw, 1 after it was logged, 2 after the hydrated frame was logged. */
    private int frameDrawn;
    private long lastTouchAt;
    private android.view.ViewTreeObserver.OnGlobalLayoutListener frameWatch;

    private void framePart(String name, View v) { frameParts.put(name, v); }

    /** Where every named part is now, in dp from the top of the screen: {top, height}. */
    private java.util.LinkedHashMap<String, int[]> frameNow() {
        java.util.LinkedHashMap<String, int[]> out = new java.util.LinkedHashMap<>();
        float d = getResources().getDisplayMetrics().density;
        int[] at = new int[2];
        java.util.LinkedHashMap<String, View> parts = new java.util.LinkedHashMap<>();
        if (barBack != null) parts.put("app bar", barBack);
        parts.putAll(frameParts);
        View first = null;
        for (int i = 0; results != null && i < results.getChildCount(); i++) {
            View c = results.getChildAt(i);
            if (c.getTag(R.id.dayside_browse_row_id) != null) { first = c; break; }
        }
        if (first != null) parts.put("first row", first);
        View armedRow = null;
        for (int i = 0; armedId != null && results != null && i < results.getChildCount(); i++) {
            View c = results.getChildAt(i);
            if (armedId.equals(c.getTag(R.id.dayside_browse_row_id))) { armedRow = c; break; }
        }
        if (armedRow != null && armedRow != first) parts.put("armed row", armedRow);
        for (java.util.Map.Entry<String, View> e : parts.entrySet()) {
            View v = e.getValue();
            if (!v.isAttachedToWindow() || !v.isShown()) continue;
            v.getLocationOnScreen(at);
            out.put(e.getKey(), new int[] { Math.round(at[1] / d), Math.round(v.getHeight() / d) });
        }
        return out;
    }

    private void logFrame(String when) {
        StringBuilder line = new StringBuilder("browse.frame ").append(when).append(' ').append(kind);
        JSONObject ev = new JSONObject();
        for (java.util.Map.Entry<String, int[]> e : frameNow().entrySet()) {
            line.append(" | ").append(e.getKey()).append(' ').append(e.getValue()[0]).append('+').append(e.getValue()[1]);
            try { ev.put(e.getKey(), e.getValue()[0] + "+" + e.getValue()[1]); } catch (org.json.JSONException ignored) { }
        }
        Log.i(TAG, line.toString());
        try { UiTelemetry.event("Browse", "browse.frame", ev.put("when", when).put("kind", kind)); } catch (org.json.JSONException ignored) { }
    }

    /**
     * On every layout of a video detail page: the frame at first draw, again once home answered, and a
     * browse.layout-shift line for any part whose top or height moved since first drawn with no touch in
     * the last second (the measure to drive to zero).
     */
    private void watchFrame() {
        if (frameWatch != null || page == null) return;
        frameWatch = () -> {
            if (!(video() && detail()) || frameParts.isEmpty()) return;
            if (frameDrawn == 0) {
                frameDrawn = 1;
                frameSeen.putAll(frameNow());
                logFrame("first-draw");
                return;
            }
            if (frameDrawn == 1 && aboutAnswered && !rows.isEmpty()) {
                frameDrawn = 2;
                page.postDelayed(() -> logFrame("hydrated"), 300);
            }
            boolean byTouch = SystemClock.elapsedRealtime() - lastTouchAt < 1000;
            for (java.util.Map.Entry<String, int[]> e : frameNow().entrySet()) {
                int[] was = frameSeen.get(e.getKey()), now = e.getValue();
                if (was == null) { frameSeen.put(e.getKey(), now); continue; }
                if (was[0] == now[0] && was[1] == now[1]) continue;
                frameSeen.put(e.getKey(), now);
                if (byTouch || "first row".equals(e.getKey())) continue;   // the list's own scroll moves rows
                Log.i(TAG, "browse.layout-shift " + e.getKey() + " top " + (now[0] - was[0]) + "dp height " + (now[1] - was[1]) + "dp");
                try {
                    UiTelemetry.event("Browse", "browse.layout-shift", new JSONObject().put("element", e.getKey())
                            .put("topDp", now[0] - was[0]).put("heightDp", now[1] - was[1]).put("kind", kind));
                } catch (org.json.JSONException ignored) { }
            }
        };
        page.getViewTreeObserver().addOnGlobalLayoutListener(frameWatch);
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN) lastTouchAt = SystemClock.elapsedRealtime();
        // Any touch ends the hold on the resumed row: a row's own click takes the DOWN before the scroller sees it.
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && focusLayout != null) stopFocus("touched");
        // A drag that starts on a list row is the row's (RowSwipe); the header and anywhere else page to the neighbours.
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN) rowGesture = RowSwipe.owner(onRow(e), neighbours.pages()) == RowSwipe.Owner.ROW;
        if (!rowGesture && ((detail() && neighbours.pages()) || panelsShown()) && swipe != null && swipe.onTouchEvent(e)) {
            MotionEvent cancel = MotionEvent.obtain(e);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            super.dispatchTouchEvent(cancel);
            cancel.recycle();
            return true;
        }
        return super.dispatchTouchEvent(e);
    }

    private boolean detail() { return "level".equals(mode) && MediaKind.detail(kind); }

    /** This gesture began on a list row: the neighbours' page swipe sits it out. */
    private boolean rowGesture;

    /** Whether {@code e} lands on a season's or an episode's row (one that drills: mediaRow tags it). */
    private boolean onRow(MotionEvent e) {
        View root = getWindow().getDecorView();
        return rowUnder(root, (int) e.getRawX(), (int) e.getRawY());
    }

    private static boolean rowUnder(View v, int x, int y) {
        if (v.getVisibility() != View.VISIBLE) return false;
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        if (x < at[0] || y < at[1] || x >= at[0] + v.getWidth() || y >= at[1] + v.getHeight()) return false;
        if (v.getTag(R.id.dayside_browse_row_up) != null) return true;
        if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = g.getChildCount() - 1; i >= 0; i--) if (rowUnder(g.getChildAt(i), x, y)) return true;
        }
        return false;
    }

    // ── drilling: a row swiped left opens its page, swiped right goes up to this page's parent (RowSwipe) ──

    /** Where up goes from this page: an episode's season, a season's show; back when that page opened this one. */
    private RowSwipe.Up upRoute() {
        String from = getIntent().getStringExtra(EXTRA_FROM_PAGE);
        if ("episode".equals(kind)) {
            String season = seasonOf();
            return RowSwipe.up(kind, from == null ? "" : from, season.isEmpty() ? "" : ShowContext.page(season), "season",
                    about == null ? "" : about.optString("seasonTitle", ""));
        }
        if ("season".equals(kind)) {
            // A season that stands for its show has no show page to go up to (OneSeason): back only.
            String show = onlySeason || about == null ? "" : about.optString("showId", "");
            return RowSwipe.up(kind, from == null ? "" : from, show.isEmpty() ? "" : ShowContext.page(show), "show",
                    about == null ? "" : about.optString("show", ""));
        }
        return RowSwipe.up(kind, from == null ? "" : from, "", "", "");
    }

    /** The noun of this page's parent (the lexicon): an episode's season is a course when it is named one. */
    private dev.daysidestation.dayside.shellkit.Lexicon.Words parentWords() {
        if ("episode".equals(kind)) {
            return dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.season(
                    about == null ? "" : about.optString("seasonTitle", "")));
        }
        return dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.SHOW);
    }

    private void drill(RowSwipe.Drill d, JSONObject n, String rowKind) {
        try {
            UiTelemetry.event("Browse", "ui.swipe", new JSONObject().put("control", "browse.row").put("direction", d == RowSwipe.Drill.DOWN ? "left" : "right"));
            UiTelemetry.event("Browse", "browse.drill", new JSONObject().put("to", d == RowSwipe.Drill.DOWN ? "down" : "up").put("kind", d == RowSwipe.Drill.DOWN ? rowKind : kind));
        } catch (org.json.JSONException ignored) { }
        if (d == RowSwipe.Drill.DOWN) {
            openDetail(n, rowKind, null);
            overridePendingTransition(R.anim.dayside_browse_in_right, R.anim.dayside_browse_out_left);
            return;
        }
        drillUp();
    }

    /** Up a level: back when the parent opened this page (or none is known), else the parent's page by its route. */
    private void drillUp() {
        RowSwipe.Up up = upRoute();
        if (!up.back) {
            open(this, "level", up.id, up.kind, up.title, "", "");
        }
        finish();
        overridePendingTransition(R.anim.dayside_browse_in_left, R.anim.dayside_browse_out_right);
    }

    /** A level of the text library (readalong spec 8.2): Scripture, a volume, a book, a conference, Hymns, Poems. */
    private boolean textPage() { return "level".equals(mode) && parent != null && parent.startsWith("c:" + "text:"); }

    /** A scripture book of the text library: its chapters are a number grid (ChapterGrid), not rows. */
    private boolean textBook() { return "level".equals(mode) && ChapterGrid.isTextBook(parent, kind); }

    /**
     * A songbook (the text library's Hymns, a singalong collection): the Hymn number field, and its songs as one
     * compact line each, numbered by hymn number ("5 · High on the Mountain Top · 4 min").
     */
    /** A songbook's page is the whole book (a thousand songs at most): its number rail covers it, and a number typed is there. */
    private static final int SONGBOOK_PAGE = 1000;

    private boolean songbook() { return "level".equals(mode) && HymnNumber.isSongbook(parent); }

    /**
     * A level of the library that is a list of things, not one thing's page: a shelf, a library, Movies, Shows.
     * Its rows take a grid's shape (LevelShape) and its status words float over the list.
     */
    private boolean browseLevel() { return "level".equals(mode) && parent != null && !detail() && !textPage(); }

    /** A Movies or Shows page or level (Phase B1): library-movies, library-shows, show, season, movie, episode. */
    private boolean video() { return "level".equals(mode) && MediaKind.isVideo(kind); }

    /**
     * Whether this level's last answer is kept on the phone and drawn at once while home's comes. A video level is
     * not (its marks and places are true only now), except a Library shelf's first page (owner, 2026-12-15: TV
     * Shows or Stage must not open on a loading page): its posters are drawn from the last answer and the live one
     * replaces them a moment later.
     */
    private boolean keptLevel() { return videoLevelKind() == null || ShelfWarm.shelf(parent); }

    /** A video level the payload reads as video (a list of films, shows, seasons or episodes), or null. */
    private String videoLevelKind() {
        if (!"level".equals(mode)) return null;
        switch (kind) {
            case "library-movies": case "library-shows": case "show": case "season": return kind;
            default: return null;
        }
    }

    /** A film's or an episode's own page: no rows, only its header. */
    private boolean videoLeafPage() { return video() && !MediaKind.listsRows(kind); }

    /** A season's or a show's page: its header is a fixed panel and only its list scrolls. */
    private boolean fixedPanel() { return video() && detail() && !videoLeafPage(); }

    /** Whether this video page is marked watched (home's about, else the words of the row it came from). */
    private boolean pageWatched() {
        return VideoHeader.watched(about, rowWatched || (about == null && subtitle.endsWith("Watched")));
    }

    /** The page's frame: header (a detail page), status, the A–Z strip and the rows. */
    private void buildPage() {
        frameParts.clear();
        frameSeen.clear();
        frameDrawn = 0;
        watchFrame();
        column.removeAllViews();
        statusSlot.removeAllViews();
        shape = LevelShape.Shape.ROWS;
        windowStart = 0;
        windowLetter = 0;
        sameLine = "";
        levelField = null;
        beforeSearch = null;
        wholeLevel = null;
        searchGen++;
        rail.setVisibility(View.GONE);
        numberRail.setVisibility(View.GONE);
        drawPanels(shelfRoot == null ? null : keptTabs());
        rows.clear();
        rowViews.clear();
        about = null;
        aboutAnswered = false;
        // Arming lasts the page view: back on the page, the button's own row is armed again.
        armedId = "";
        progressLine = null;
        partPlaces = null;
        // A neighbour's page (a swipe) is another book: its summary and header come with its own answer.
        textLevel = null;
        textHeaderShown = "";
        countLine = null;
        countRule = null;
        headerBox = new LinearLayout(this);
        headerBox.setOrientation(LinearLayout.VERTICAL);
        // A season's or a show's header is the fixed panel over its list (panel); any other page's scrolls with it.
        panelColumn.removeAllViews();
        boolean fixed = fixedPanel();
        if (fixed) panelColumn.addView(headerBox);
        else column.addView(headerBox);
        panel.setVisibility(fixed ? View.VISIBLE : View.GONE);
        panelFoot.setVisibility(fixed ? View.VISIBLE : View.GONE);
        panelFoot.removeAllViews();
        // The list's first still 8 dp under the panel's edge (its row's own 4 dp, and 4 here); rows 8 dp apart.
        column.setPaddingRelative(column.getPaddingStart(), fixed ? dp(ItemPage.GAP_IN_GROUP_DP) : video() && detail() ? 0 : dp(Space.S),
                column.getPaddingEnd(), dp(Space.XL));
        panel.scrollTo(0, 0);
        status = t.text(this, "", Type.LABEL, t.inkMuted, false);
        if (videoLeafPage()) {
            // A film's or an episode's page has no level under it: no status row, no count (ItemPage).
            countLine = null;
            fillHeader();
        } else if (detail()) {
            // One row over the list, reserved from the first frame (DetailLook.slots): the loading
            // or failure words on the left, one line, and the count flush right with a hairline
            // under it (as Plexamp). The words never take a line of their own, so the list does
            // not move when they go (2026-11-27: Inferno's rows jumped up as "Loading…" left).
            LinearLayout statusRow = new LinearLayout(this);
            statusRow.setGravity(Gravity.CENTER_VERTICAL);
            // A season's or a show's page (ItemPage): its count is the facts line, so the row is only the
            // loading or failure words, and takes no room without them (no blank band over the list).
            final boolean vid = video();
            statusRow.setPadding(0, dp(4), 0, dp(6));
            status.setMaxLines(1);
            status.setEllipsize(TextUtils.TruncateAt.END);
            status.setVisibility(View.INVISIBLE);
            if (vid) statusRow.setVisibility(View.GONE);
            status.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void afterTextChanged(Editable e) {
                    status.setVisibility(e.length() == 0 ? View.INVISIBLE : View.VISIBLE);
                    if (vid) statusRow.setVisibility(e.length() == 0 ? View.GONE : View.VISIBLE);
                }
            });
            statusRow.addView(status, new LinearLayout.LayoutParams(0, -2, 1));
            countLine = t.text(this, "\u00A0", Type.LABEL, t.inkMuted, false);
            countLine.setGravity(Gravity.END);
            countLine.setMaxLines(1);
            countLine.setPadding(dp(8), 0, 0, 0);
            if (!vid) statusRow.addView(countLine, new LinearLayout.LayoutParams(-2, -2));
            column.addView(statusRow, new LinearLayout.LayoutParams(-1, -2));
            // A season's or a show's count is its facts line (ItemPage): no second count, no hairline.
            if (MediaKind.listsRows(kind) && !MediaKind.aboutPerson(kind) && !textBook() && !video()) {
                countRule = new View(this);
                countRule.setBackgroundColor(t.outline);
                column.addView(countRule, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1) / 2)));
            } else {
                countLine = null;
            }
            fillHeader();
        } else if (browseLevel()) {
            // The words float over the list's top as a pill: no band reserved over the rows for them, and
            // nothing moves when they come or go (owner, 2026-12-15: 40 dp of empty space over the first row).
            fillHeader();
            status.setMaxLines(2);
            status.setPadding(dp(12), dp(6), dp(12), dp(6));
            status.setBackground(t.round(t.surface, Radius.SMALL));
            status.setElevation(dp(2));
            status.setVisibility(View.GONE);
            status.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
                @Override public void afterTextChanged(Editable e) { status.setVisibility(e.length() == 0 ? View.GONE : View.VISIBLE); }
            });
            statusSlot.addView(status);
        } else {
            fillHeader();
            column.addView(status);
            if (MODE_LIBRARY.equals(mode)) {
                // The Library's first heading sits right under the bar: the words take room only while there are some.
                status.setVisibility(View.GONE);
                status.addTextChangedListener(new TextWatcher() {
                    @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
                    @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
                    @Override public void afterTextChanged(Editable e) { status.setVisibility(e.length() == 0 ? View.GONE : View.VISIBLE); }
                });
            } else {
                status.setMinHeight(dp(20));
            }
        }
        // A page of numbered parts is one column of compact lines; any other list takes the
        // columns that fit. Flat items reach into the page margin by their own padding, so their
        // words line up with the header while their ripple runs to the edge on a phone.
        LinearLayout.LayoutParams resultsLp = new LinearLayout.LayoutParams(-1, -2);
        if (textBook()) {
            // A scripture book's chapters: as many 56 dp cells as fit across, numbers only (readalong spec 8.2).
            results = new AdaptiveGrid(this, ChapterGrid.CELL_DP, 64).gutter(Space.S).rowGap(Space.S);
            resultsLp.topMargin = dp(Space.S);
        } else {
            results = new AdaptiveGrid(this, ROW_MIN_DP, detail() && isPartPage(kind) ? 1 : ROW_MAX_COLUMNS).rowGap(0);
            resultsLp.setMarginStart(-dp(ListItem.FLAT_INSET_DP));
            resultsLp.setMarginEnd(-dp(ListItem.FLAT_INSET_DP));
        }
        column.addView(results, resultsLp);
        // A level that pages itself looks for its More row after every layout of the rows (a first page that does
        // not fill two screens asks the next at once).
        results.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> { if (pagesItself()) scroller.post(this::nextPageIfNear); });
        if (MODE_LIBRARY.equals(mode)) {
            // The Library's tiles (phone 395), drawn in place of the rows when home answers with shelves.
            shelvesBox = new LinearLayout(this);
            shelvesBox.setOrientation(LinearLayout.VERTICAL);
            column.addView(shelvesBox, new LinearLayout.LayoutParams(-1, -2));
        }
        keyed = new dev.daysidestation.dayside.shellkit.KeyedRows<>(results, new dev.daysidestation.dayside.shellkit.KeyedRows.Rows<JSONObject>() {
            @Override public String key(JSONObject n) { return n.optString("id"); }
            @Override public String signature(JSONObject n) { return n.toString() + "|" + bookSignature(n) + "|" + isPlayingRow(n) + "|" + seasonFocus.equals(n.optString("id")) + "|" + sameLine; }
            @Override public View create(JSONObject n) { return row(n, null); }
            // A changed row is drawn again; an unchanged one is not touched.
            @Override public View update(View old, JSONObject n) { return row(n, null); }
        });
        if (barTitle != null) barTitle.setText(title);
    }

    private void startLevel() {
        if (videoLeafPage()) {
            // A film or an episode: its header only; home's about fills it.
        } else if (detail() && !MediaKind.listsRows(kind)) {
            status.setText("Plays as a radio station: its songs with station IDs between them.");
        } else {
            showCached();
            load(0);
        }
        // A person's header; or a page opened by a link with no name yet (dayside://media/book/<id>):
        // its title, by-line and cover come from home's info.
        // An album's too: its artist and year for the by-line ("Rush · 2007"); a book's for its
        // author, whose page the by-line opens.
        // A text library page has no about (its rows and its row's by-line say what it is).
        if ((MediaKind.aboutPerson(kind) || "album".equals(MediaKind.normal(kind)) || "book".equals(kind) || (detail() && title.isEmpty()) || (video() && detail())) && "level".equals(mode) && !textPage()) loadAbout();
        prefetchNeighbours();
    }

    // ── search ──────────────────────────────────────────────────────────────

    private EditText field;
    private final Runnable debounced = () -> runSearch(field == null ? "" : field.getText().toString());

    private EditText searchField(String query) {
        field = new EditText(this);
        field.setHint(onTarget.isEmpty() ? "Books, talks, albums, artists, playlists" : "Play on " + onTargetName);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT);
        field.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        field.setText(query);
        field.setTextColor(t.ink);
        field.setHintTextColor(t.inkMuted);
        t.style(field, Type.TITLE, t.ink, false);
        field.setBackground(null);
        field.setPadding(0, dp(8), 0, dp(8));
        field.setGravity(Gravity.CENTER_VERTICAL);
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) {
                main.removeCallbacks(debounced);
                if (s.toString().trim().isEmpty()) showRecent(); else main.postDelayed(debounced, SEARCH_DEBOUNCE_MS);
            }
        });
        field.setOnEditorActionListener((v, action, e) -> { main.removeCallbacks(debounced); runSearch(v.getText().toString()); return true; });
        UiTelemetry.tag(field, "search.field");
        if (query.isEmpty()) field.requestFocus();
        return field;
    }

    /** The field and, once something is typed, a clear button: one row, the width of the bar. */
    private View searchHeader(EditText input) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.addView(input, new LinearLayout.LayoutParams(0, -1, 1));
        ImageButton clear = iconButton(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_close, "Clear search");
        UiTelemetry.tag(clear, "search.clear");
        clear.setOnClickListener(v -> {
            input.setText("");
            input.requestFocus();
            android.view.inputmethod.InputMethodManager ime = getSystemService(android.view.inputmethod.InputMethodManager.class);
            if (ime != null) ime.showSoftInput(input, 0);
        });
        clear.setVisibility(input.getText().length() == 0 ? View.GONE : View.VISIBLE);
        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) { clear.setVisibility(s.length() == 0 ? View.GONE : View.VISIBLE); }
        });
        row.addView(clear, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return row;
    }

    /** The search field in the page's margins, as wide as the list under it at most (no action bar). */
    private View searchBar(View fieldView) {
        LinearLayout holder = new LinearLayout(this);
        holder.setOrientation(LinearLayout.VERTICAL);
        holder.addView(fieldView);
        return MaxWidthFrame.centred(this, holder, pageMaxDp());
    }

    /** The widest the page's content grows: one readable column for a detail page, the page's widest for a list. */
    private int pageMaxDp() { return detail() ? WindowClass.READABLE_MAX_DP : WindowClass.PAGE_MAX_DP; }

    /** A line across the whole list (a heading, Try again): inset as a flat item's words are. */
    private void fullRow(View v) {
        results.addFullSpan(inset(v));
    }

    private View inset(View v) {
        v.setPaddingRelative(dp(ListItem.FLAT_INSET_DP) + v.getPaddingStart(), v.getPaddingTop(), dp(ListItem.FLAT_INSET_DP) + v.getPaddingEnd(), v.getPaddingBottom());
        return v;
    }

    private void showRecent() {
        generation++;
        letSearchGo();
        retry.cancel();
        main.removeCallbacks(retryTimer);
        clearResults();
        JSONArray recent = recent();
        // Searching to play on a player: its shelf (pinned, played here) sits above Recent searches.
        if (!onTarget.isEmpty()) {
            if (shelf == null) shelf = new DeviceShelf(this, t, media, io, onTarget, (mediaId, title, art) ->
                    playOnTarget(mediaId, false, title, "", art, false));
            if (shelf.view().getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) shelf.view().getParent()).removeView(shelf.view());
            results.addFullSpan(shelf.view());
            shelf.refresh();
        }
        status.setText(recent.length() == 0 ? "Search the household's books, talks, music and playlists." : "Recent searches");
        for (int i = 0; i < recent.length(); i++) {
            String q = recent.optString(i);
            ListItem r = new ListItem(this, t).leadingIcon(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search).headline(q);
            t.style(r.headlineView(), Type.BODY, t.ink, false);
            r.setOnClickListener(v -> { field.setText(q); field.setSelection(q.length()); runSearch(q); });
            UiTelemetry.tag(r, "search.recent");
            results.addItem(r);
        }
        if (recent.length() > 0) fullRow(link("Clear recent searches", "search.clear_recent", () -> {
            prefs().edit().remove("recent").apply();
            showRecent();
        }));
    }

    private void runSearch(String raw) { runSearch(raw, false); }

    /** @param automatic a retry the screen planned itself (the person's own search starts the count again) */
    private void runSearch(String raw, boolean automatic) {
        final String q = raw == null ? "" : raw.trim();
        if (q.isEmpty()) { showRecent(); return; }
        main.removeCallbacks(retryTimer);
        if (automatic) retry.retryStarted(q); else retry.begin(q);
        Log.i(TAG, "search " + (automatic ? "retry" : "asked") + " length=" + q.length());
        final int mine = ++generation;
        letSearchGo();
        status.setText("Searching…");
        final long askedAt = android.os.SystemClock.elapsedRealtime();
        searchIo.execute(() -> {
            // Typed past while it waited in the queue: this search is not asked at all.
            if (mine != generation) return;
            JSONObject answer;
            String reason = "", failure = "";
            try { answer = new JSONObject(media.lookupStream(q, WAIT_MS)); }
            catch (Exception failed) {
                answer = null; reason = reasonOf(failed); failure = failed.getClass().getSimpleName();
                Log.w(TAG, "search failed: " + failure);
            }
            deliver(q, mine, answer, reason, failure, askedAt);
            // Home's slower sources (Plex), drawn below what is shown as each answers.
            while (answer != null && streaming(answer) && mine == generation && !isFinishing()) {
                int id = answer.optInt("searchId");
                liveSearchId = id;
                JSONObject next;
                try { next = new JSONObject(media.lookupNext(q, id, answer.optInt("seq"), SEARCH_POLL_MS, WAIT_MS)); }
                catch (Exception failed) {
                    // The payload went away mid-search: what came stands, as a finished answer.
                    Log.w(TAG, "search next failed: " + failed.getClass().getSimpleName());
                    try { next = new JSONObject(answer.toString()).put("done", true).put("plexLate", !answer.optBoolean("plexDone")); }
                    catch (Exception never) { break; }
                }
                if (next.optBoolean("gone")) break;
                answer = next;
                deliver(q, mine, answer, "", "", askedAt);
            }
            if (liveSearchId == (answer == null ? 0 : answer.optInt("searchId"))) liveSearchId = 0;
        });
    }

    /** A streamed answer with more to come (an older payload's answer has no searchId: it is whole). */
    private static boolean streaming(JSONObject answer) {
        return answer.optBoolean("ok") && answer.has("searchId") && !answer.optBoolean("done", true);
    }

    private void deliver(String q, int mine, JSONObject answer, String reason, String failure, long askedAt) {
        main.post(() -> { if (mine == generation && !isFinishing()) showResults(q, answer, reason, failure, askedAt); });
    }

    /** The payload stops reading the search on screen (home stops its sources): a new keystroke, the field cleared, the page closed. */
    private void letSearchGo() {
        final int id = liveSearchId;
        if (id <= 0) return;
        liveSearchId = 0;
        try { cancelIo.execute(() -> media.lookupCancel(id)); } catch (java.util.concurrent.RejectedExecutionException closing) { /* closed */ }
    }

    // ── search failover: home not answering is asked again by itself, never drawn as "no results" ──

    private final SearchRetry retry = new SearchRetry(android.os.SystemClock::elapsedRealtime);
    private String retryText = "";
    private final Runnable retryTimer = this::onRetryTimer;

    private void onRetryTimer() {
        if (isFinishing() || isDestroyed() || field == null) return;
        String q = field.getText().toString().trim();
        if (!q.equals(retryText)) return;
        long left = retry.timerFired(q);
        if (left == SearchRetry.FIRE) runSearch(q, true);
        else if (left > 0) main.postDelayed(retryTimer, left);   // fired early: wait out what is left
    }
    private android.net.ConnectivityManager.NetworkCallback networkWatch;

    /** Connectivity returning retries a search that was waiting for the network (never one on its timer). */
    private void watchNetwork() {
        if (networkWatch != null || !MODE_SEARCH.equals(mode)) return;
        try {
            android.net.ConnectivityManager cm = getSystemService(android.net.ConnectivityManager.class);
            if (cm == null) return;
            final NetworkEdge edge = new NetworkEdge();
            networkWatch = new android.net.ConnectivityManager.NetworkCallback() {
                @Override public void onLost(android.net.Network n) { edge.onLost(); }

                @Override public void onCapabilitiesChanged(android.net.Network n, android.net.NetworkCapabilities c) {
                    // Only a not-validated to validated change is "back"; signal and bandwidth reports are not.
                    if (!edge.onCapabilities(c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED))) return;
                    main.post(() -> {
                        if (isFinishing() || isDestroyed() || field == null) return;
                        String q = field.getText().toString().trim();
                        if (retry.networkBack(q)) { main.removeCallbacks(retryTimer); runSearch(q, true); }
                    });
                }
            };
            cm.registerDefaultNetworkCallback(networkWatch);
        } catch (RuntimeException cannot) {
            networkWatch = null;
            Log.w(TAG, "network watch unavailable: " + cannot.getClass().getSimpleName());
        }
    }

    private void unwatchNetwork() {
        if (networkWatch == null) return;
        try { getSystemService(android.net.ConnectivityManager.class).unregisterNetworkCallback(networkWatch); }
        catch (RuntimeException already) { /* not registered */ }
        networkWatch = null;
    }

    /** Plans the next try after a failure (or an offline answer) and says so; returns what the line should add. */
    private SearchRetry.Waiting planRetry(String q, dev.daysidestation.dayside.shellkit.FailureWords.Cause cause, String reason) {
        boolean network = cause != dev.daysidestation.dayside.shellkit.FailureWords.Cause.OFFLINE;
        int plan = retry.failed(q, reason, network);
        if (plan == SearchRetry.ON_NETWORK) return SearchRetry.Waiting.NETWORK;
        if (plan == SearchRetry.NONE) return SearchRetry.Waiting.NONE;
        retryText = q;
        main.postDelayed(retryTimer, plan);
        return SearchRetry.Waiting.TIMER;
    }

    /** What failed, for the log store: the reason, the payload's branch and failure, and the plan. */
    private void logSearchFailure(String q, JSONObject answer, String reason, String failed, int results, boolean offline, SearchRetry.Waiting planned) {
        try {
            UiTelemetry.event("Browse", "search.query", new JSONObject().put("length", q.length()).put("results", results)
                    .put("offline", offline).put("failed", true)
                    .put("reason", answer != null ? dev.daysidestation.dayside.shellkit.FailureWords.reasonOf(answer) : reason)
                    .put("branch", answer != null ? answer.optString("branch", "") : "port")
                    .put("failure", answer != null ? answer.optString("failure", "") : failed)
                    .put("retry", planned.name().toLowerCase(java.util.Locale.ROOT))
                    // The offline search over kept texts stopped at its row cap or time budget (readalong B15).
                    .put("textTruncated", answer != null && answer.optBoolean("textTruncated")));
        } catch (Exception ignored) { }
    }

    /** The cause of a failed or offline answer: what the payload said went wrong, and this phone's network. */
    private dev.daysidestation.dayside.shellkit.FailureWords.Cause causeOf(JSONObject answer, String reason) {
        String r = answer != null ? dev.daysidestation.dayside.shellkit.FailureWords.reasonOf(answer) : reason;
        return dev.daysidestation.dayside.shellkit.FailureWords.cause(r, dev.daysidestation.dayside.shellkit.FailureWords.networkValidated(this));
    }

    /** "starting" while the payload is not up yet; otherwise none (the payload's answer says why). */
    private static String reasonOf(Exception failed) {
        return failed instanceof dev.daysidestation.dayside.api.PayloadPort.NotReadyException ? "starting" : "";
    }

    private boolean waitingUp;

    /** Once, when the payload attaches: {@code then} on the main thread, if this page is still open. */
    private void whenUp(Runnable then) {
        if (waitingUp) return;
        waitingUp = true;
        Thread w = new Thread(() -> {
            boolean up = media.awaitReady(10 * 60_000L);
            main.post(() -> { waitingUp = false; if (up && !isFinishing() && !isDestroyed()) then.run(); });
        }, "Dayside-browse-wait");
        w.setDaemon(true);
        w.start();
    }

    private void clearResults() {
        drawnGeneration = -1;
        drawnKeys.clear();
        results.removeAllViews();
        keyed.reset();
    }

    /** The search group of the reference row (drawn above the groups, no heading). */
    private static final String REFERENCE = "reference";
    /** The words the results on screen answer: a by-words row draws them in full ink. */
    private String shownQuery = "";

    /** The keys of the search rows and headings on screen, in order (SearchRows), and the search they belong to. */
    private final List<String> drawnKeys = new ArrayList<>();
    private final java.util.Map<String, TextView> drawnHeadings = new java.util.HashMap<>();
    private int drawnGeneration = -1;
    /** This search's first row and Plex's answer, ms after it was asked (-1: not yet). */
    private long firstRowMs = -1, plexMs = -1;
    private int timedGeneration = -1;

    private void showResults(String q, JSONObject answer, String reason, String failure, long askedAt) {
        shownQuery = q;
        if (answer == null || !answer.optBoolean("ok", false)) {
            clearResults();
            searchGroups.clear();
            dev.daysidestation.dayside.shellkit.FailureWords.Cause cause = causeOf(answer, reason);
            SearchRetry.Waiting planned = cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.STARTING ? SearchRetry.Waiting.NONE
                    : planRetry(q, cause, answer != null ? dev.daysidestation.dayside.shellkit.FailureWords.reasonOf(answer) : reason);
            SearchState state = SearchState.of(q, false, false, 0, cause, planned);
            status.setText(state.line);
            logSearchFailure(q, answer, reason, failure, 0, cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.OFFLINE, planned);
            fullRow(link("Try again", "search.retry", () -> runSearch(q)));
            // Typed while the app was starting up (or its code was being replaced): searched
            // again by itself the moment it is up, not left for a second tap (audit).
            if (cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.STARTING) whenUp(() -> {
                if (field != null && q.equals(field.getText().toString())) runSearch(q);
            });
            return;
        }
        final boolean partial = streaming(answer);
        JSONArray groups = answer.optJSONArray("groups");
        boolean offline = answer.optBoolean("offline");
        // A scripture reference home matched: one row above every group, under no heading (spec 10.1).
        JSONObject reference = offline ? null : answer.optJSONObject("reference");
        boolean plexLate = !offline && answer.optBoolean("plexLate");
        TextRows.Counts texts = TextRows.counts(answer);
        int count = reference == null ? 0 : 1;
        for (int g = 0; groups != null && g < groups.length(); g++) count += groups.optJSONObject(g).optJSONArray("items").length();
        if (timedGeneration != generation) { timedGeneration = generation; firstRowMs = -1; plexMs = -1; }
        long since = android.os.SystemClock.elapsedRealtime() - askedAt;
        if (count > 0 && firstRowMs < 0) firstRowMs = since;
        if (plexMs < 0 && !offline && answer.optBoolean("plexDone", !partial)) plexMs = since;
        SearchState state;
        if (partial) {
            // More is coming: what came is drawn, never "Nothing called…" before every source answered.
            state = SearchState.partial(count);
        } else {
            rememberSearch(q);
            // Offline answers are what is kept on this phone; the line says why home did not answer.
            dev.daysidestation.dayside.shellkit.FailureWords.Cause offCause = offline ? causeOf(answer, "") : null;
            SearchRetry.Waiting planned = SearchRetry.Waiting.NONE;
            if (offline) {
                planned = planRetry(q, offCause, dev.daysidestation.dayside.shellkit.FailureWords.reasonOf(answer));
                logSearchFailure(q, answer, "", "", count, true, planned);
            } else {
                retry.succeeded(q);
                int videoCount = 0;
                for (int g = 0; groups != null && g < groups.length(); g++) {
                    String key = groups.optJSONObject(g).optString("key");
                    if ("movies".equals(key) || "shows".equals(key)) videoCount += groups.optJSONObject(g).optJSONArray("items").length();
                }
                int lists = 0;
                for (int g = 0; groups != null && g < groups.length(); g++) {
                    if ("lists".equals(groups.optJSONObject(g).optString("key"))) lists = groups.optJSONObject(g).optJSONArray("items").length();
                }
                // Counts and times only (spec 10.8): never the query, a title or the words.
                try { UiTelemetry.event("Browse", "search.query", new JSONObject().put("length", q.length()).put("results", count).put("video", videoCount).put("offline", false)
                        .put("text", texts.text).put("reference", reference != null).put("textMatches", texts.textMatches)
                        .put("lists", lists).put("streamed", answer.has("searchId"))
                        .put("firstResultMs", firstRowMs).put("plexMs", plexMs)
                        .put("textLate", answer.optBoolean("textLate")).put("plexLate", plexLate)); }
                catch (Exception ignored) { }
            }
            // Only a real empty answer from home says "Nothing called"; kept-only answers say what was searched.
            // Plex failed and the text sources answered: the line says so, also over no results (B3 review).
            state = SearchState.of(q, true, offline, count, offCause, planned, plexLate);
        }
        status.setText(state.line);

        // What the page holds now, each with its key: added to what is shown, or drawn again whole.
        List<String> keys = new ArrayList<>();
        List<java.util.function.Supplier<View>> make = new ArrayList<>();
        List<Boolean> wide = new ArrayList<>();
        java.util.Map<String, String> headings = new java.util.HashMap<>();
        searchGroups.clear();
        if (state.tryAgain) {
            keys.add("again");
            make.add(() -> inset(link("Try again", "search.retry", () -> runSearch(q))));
            wide.add(true);
        }
        if (count > 0) {
            if (reference != null) {
                List<JSONObject> lead = new ArrayList<>();
                lead.add(reference);
                searchGroups.put(REFERENCE, lead);
                keys.add("ref|" + reference.optString("id"));
                make.add(() -> row(reference, REFERENCE));
                wide.add(false);
            }
            // The group asked for (Now playing's album or artist line) comes first.
            List<JSONObject> ordered = new ArrayList<>();
            for (int g = 0; groups != null && g < groups.length(); g++) {
                JSONObject grp = groups.optJSONObject(g);
                if (group.equals(grp.optString("key"))) ordered.add(0, grp); else ordered.add(grp);
            }
            for (JSONObject grp : ordered) {
                final String gk = grp.optString("key");
                final String words = grp.optString("title") + (grp.optInt("more") > 0 ? " · " + grp.optInt("more") + " more" : "");
                headings.put(gk, words);
                keys.add("h|" + gk);
                make.add(() -> {
                    TextView h = t.text(this, words, Type.LABEL, t.inkMuted, true);
                    if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);   // API 28+; minSdk is 26
                    h.setPadding(0, dp(Space.L), 0, dp(Space.XS));
                    drawnHeadings.put(gk, h);
                    return inset(h);
                });
                wide.add(true);
                JSONArray items = grp.optJSONArray("items");
                List<JSONObject> list = new ArrayList<>();
                for (int i = 0; items != null && i < items.length(); i++) list.add(items.optJSONObject(i));
                searchGroups.put(gk, list);
                for (JSONObject n : list) {
                    keys.add("r|" + gk + "|" + n.optString("id"));
                    make.add(() -> row(n, gk));
                    wide.add(false);
                }
            }
        }
        int[] adds = drawnGeneration == generation ? SearchRows.inserts(drawnKeys, keys) : null;
        if (adds == null) {
            clearResults();
            drawnHeadings.clear();
            for (int i = 0; i < keys.size(); i++) {
                View v = make.get(i).get();
                if (wide.get(i)) results.addFullSpan(v); else results.addItem(v);
            }
        } else {
            // Only what is new: the rows above stay where they are, under the person's finger.
            for (int i : adds) results.addView(make.get(i).get(), i, new AdaptiveGrid.LayoutParams(wide.get(i)));
            for (java.util.Map.Entry<String, String> h : headings.entrySet()) {
                TextView shown = drawnHeadings.get(h.getKey());
                if (shown != null && !h.getValue().contentEquals(shown.getText())) shown.setText(h.getValue());
            }
        }
        drawnKeys.clear();
        drawnKeys.addAll(keys);
        drawnGeneration = generation;
    }

    private JSONArray recent() {
        try { return new JSONArray(prefs().getString("recent", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    private void rememberSearch(String q) {
        JSONArray old = recent(), now = new JSONArray().put(q);
        for (int i = 0; i < old.length() && now.length() < 10; i++) if (!q.equalsIgnoreCase(old.optString(i))) now.put(old.optString(i));
        prefs().edit().putString("recent", now.toString()).apply();
    }

    // ── library and levels ──────────────────────────────────────────────────

    private String cacheKey() { return cacheKeyOf(mode, parent); }

    /** A list row before its data: the picture as a flat tile at 4 % ink, two bars of words at 6 %, at the row's height. */
    private View rowSlot(boolean poster, int rowH) {
        LinearLayout slot = new LinearLayout(this);
        slot.setGravity(Gravity.CENTER_VERTICAL);
        int inset = dp(ListItem.FLAT_INSET_DP + ItemPage.insetDp(WindowClass.of(this).marginDp()));
        slot.setPaddingRelative(inset, 0, inset, 0);
        View pic = new View(this);
        pic.setBackground(DaysideTheme.round(DaysideTheme.withAlpha(t.ink, 0x0A), dp(4)));
        slot.addView(pic, poster ? new LinearLayout.LayoutParams(dp(ItemPage.POSTER_ROW_W_DP), dp(ItemPage.POSTER_ROW_H_DP))
                : new LinearLayout.LayoutParams(dp(ItemPage.THUMB_W_DP), dp(ItemPage.THUMB_H_DP)));
        LinearLayout bars = new LinearLayout(this);
        bars.setOrientation(LinearLayout.VERTICAL);
        bars.setPaddingRelative(dp(12), 0, dp(8), 0);
        for (int i = 0; i < 2; i++) {
            View bar = new View(this);
            bar.setBackground(DaysideTheme.round(DaysideTheme.withAlpha(t.ink, 0x0F), dp(2)));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(i == 0 ? -1 : 0, dp(10));
            if (i == 1) { lp.width = -1; lp.setMarginEnd(dp(48)); }
            lp.topMargin = i == 0 ? 0 : dp(ItemPage.ROW_TEXT_LINE_DP - 10);
            bars.addView(bar, lp);
        }
        slot.addView(bars, new LinearLayout.LayoutParams(0, -2, 1));
        slot.setLayoutParams(new LinearLayout.LayoutParams(-1, dp(rowH)));
        slot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return slot;
    }

    /** The Library page's tiles (phone 395); null on any other page. */
    private LinearLayout shelvesBox;
    /** The last shelves answer drawn, so the same answer again redraws nothing. */
    private String shelvesDrawn = "";
    /** The pictures of the tiles load here, off the level's own thread. */
    private final ExecutorService shelfArt = Executors.newFixedThreadPool(2);
    /** The Library's last shelves answer, kept for the next open. */
    private static final String SHELVES_KEY = "libShelves";

    private boolean shelvesShown() { return shelvesBox != null && shelvesBox.getChildCount() > 0; }

    /**
     * The Library as tiles (phone 395; LibraryTiles, the payload's LibraryShelves): a small heading over each group
     * (Watch, Listen, Read, Learn, Photos &amp; home video, Other), its shelves as square tiles four across (the
     * shelf's art, else a mosaic of its newest covers, else its kind's glyph) with the title and word under each.
     * A tile opens the shelf's level ("c:shelf:&lt;key&gt;").
     */
    private void drawShelves(JSONObject answer, boolean fresh) {
        if (shelvesBox == null) return;
        JSONArray groups = answer.optJSONArray("groups");
        String said = String.valueOf(groups);
        int shelves = 0;
        for (int g = 0; groups != null && g < groups.length(); g++) {
            JSONArray s = groups.optJSONObject(g) == null ? null : groups.optJSONObject(g).optJSONArray("shelves");
            shelves += s == null ? 0 : s.length();
        }
        if (fresh) UiTelemetry.event("Browse", "browse.library", new JSONObject(java.util.Map.of(
                "source", "shelves", "groups", groups == null ? 0 : groups.length(), "shelves", shelves)));
        clearResults();
        rows.clear();
        status.setText("");
        status.setOnClickListener(null);
        if (said.equals(shelvesDrawn) && shelvesShown()) return;
        shelvesDrawn = said;
        shelvesBox.removeAllViews();
        shelvesBox.setVisibility(View.VISIBLE);
        int contentPx = Math.max(dp(200), getResources().getDisplayMetrics().widthPixels - 2 * dp(16));
        int side = LibraryTiles.tileWidth(Math.min(contentPx, dp(dev.daysidestation.dayside.shellkit.WindowClass.PAGE_MAX_DP)), dp(LibraryTiles.GAP_DP));
        for (int g = 0; groups != null && g < groups.length(); g++) {
            JSONObject group = groups.optJSONObject(g);
            JSONArray tiles = group == null ? null : group.optJSONArray("shelves");
            if (tiles == null || tiles.length() == 0) continue;
            shelvesBox.addView(shelfHeading(group.optString("title")));
            LibraryViews.Columns grid = new LibraryViews.Columns(this, LibraryTiles.COLUMNS, dp(LibraryTiles.GAP_DP));
            for (int i = 0; i < tiles.length(); i++) {
                JSONObject tile = tiles.optJSONObject(i);
                if (tile != null) grid.addView(shelfTile(tile, side));
            }
            shelvesBox.addView(grid, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    /**
     * A group's heading as a rail that partitions the page: its name, then a hairline to the page's
     * edge, with a group's room above it (none above the first).
     */
    private View shelfHeading(String title) {
        LinearLayout rail = new LinearLayout(this);
        rail.setGravity(Gravity.CENTER_VERTICAL);
        boolean first = shelvesBox == null || shelvesBox.getChildCount() == 0;
        rail.setPadding(0, dp(first ? Space.S : Space.XL), 0, dp(Space.S));
        TextView h = t.text(this, title, Type.TITLE, t.ink, true);
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);
        rail.addView(h, new LinearLayout.LayoutParams(-2, -2));
        View rule = new View(this);
        rule.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x33));
        rule.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, Math.max(1, dp(1)), 1);
        lp.setMarginStart(dp(Space.M));
        rail.addView(rule, lp);
        return rail;
    }

    /** One shelf: the square (art, mosaic or glyph), the title and the word; a tap opens its level. */
    private View shelfTile(JSONObject tile, int side) {
        final String title = tile.optString("title"), word = tile.optString("word"), art = tile.optString("art", "");
        final float corner = t.radius(Radius.SMALL);
        LinearLayout cell = new LinearLayout(this);
        cell.setOrientation(LinearLayout.VERTICAL);
        LibraryViews.Square square = new LibraryViews.Square(this);
        square.setClipToOutline(true);
        square.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View v, android.graphics.Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), corner); }
        });
        org.json.JSONArray covers = tile.optJSONArray("covers");
        int n = covers == null ? 0 : Math.min(4, covers.length());
        if (!art.isEmpty()) {
            // The emblem sits on the page's own colour: no fill, no scrim of ours under it.
            ImageView pic = new ImageView(this);
            pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
            square.addView(pic, new android.widget.FrameLayout.LayoutParams(-1, -1));
            String url = LibraryTiles.sized(art, side);
            loadShelfArt(url, side, true, b -> pic.setImageBitmap(b));
        } else if (n > 0) {
            square.setBackground(t.round(t.surface, Radius.SMALL));
            LibraryViews.Mosaic mosaic = new LibraryViews.Mosaic(this, n);
            square.addView(mosaic, new android.widget.FrameLayout.LayoutParams(-1, -1));
            for (int i = 0; i < n; i++) {
                final int at = i;
                loadShelfArt(covers.optString(i), Math.max(1, side / (n == 1 ? 1 : 2)) * 2, b -> mosaic.set(at, b));
            }
        } else {
            ImageView glyph = new ImageView(this);
            dev.daysidestation.dayside.shellkit.CoverGlyph.behind(glyph, t,
                    dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.valueOf(LibraryTiles.glyph(tile.optString("kind", null))), side, corner);
            square.addView(glyph, new android.widget.FrameLayout.LayoutParams(-1, -1));
        }
        cell.addView(square, new LinearLayout.LayoutParams(-1, -2));
        TextView name = t.text(this, title, Type.LABEL, t.ink, true);
        name.setMaxLines(2);
        name.setGravity(Gravity.CENTER_HORIZONTAL);
        // A long single word ("Documentaries") breaks with a hyphen, never bare mid-word.
        name.setHyphenationFrequency(android.text.Layout.HYPHENATION_FREQUENCY_FULL);
        name.setEllipsize(TextUtils.TruncateAt.END);
        name.setPadding(0, dp(LibraryTiles.TEXT_GAP_DP), 0, 0);
        cell.addView(name);
        cell.setContentDescription(title);
        // The ripple and the long-press tint keep to the tile's rounded shape (DaysideTheme.pressable's mask).
        cell.setForeground(t.pressable(DaysideTheme.round(0x00000000, corner)));
        UiTelemetry.tag(cell, "browse.shelf");
        final String id = tile.optString("id"), pageKind = tile.optString("pageKind", "library");
        // A shelf whose square is one cover (a songbook) opens with that cover in its header from the first frame.
        final String openArt = !art.isEmpty() || n != 1 ? art : covers.optString(0, "");
        cell.setOnClickListener(v -> {
            UiTelemetry.event("Browse", "browse.shelf_open", new JSONObject(java.util.Map.of("shelf", tile.optString("key"))));
            open(this, "level", id, pageKind, title, word, openArt);
        });
        return cell;
    }

    /** A tile's picture: from memory at once, else read off the main thread. */
    private void loadShelfArt(String url, int px, java.util.function.Consumer<Bitmap> into) { loadShelfArt(url, px, false, into); }

    /** A shelf's picture at {@code px}; {@code emblem}: cropped to its emblem (LibraryTiles.emblemBox), off the main thread. */
    private void loadShelfArt(String url, int px, boolean emblem, java.util.function.Consumer<Bitmap> into) {
        if (url == null || url.isEmpty()) return;
        String key = emblem ? url + "#emblem" : url;
        Bitmap cropped = emblem ? EMBLEMS.get(key) : null;
        if (cropped != null) { into.accept(cropped); return; }
        Bitmap hit = emblem ? null : dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, px);
        if (hit != null) { into.accept(hit); return; }
        shelfArt.execute(() -> {
            Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, px);
            if (b != null && emblem) {
                b = toEmblem(b);
                EMBLEMS.put(key, b);
            }
            Bitmap shown = b;
            if (shown != null) main.post(() -> { if (!isFinishing() && !isDestroyed()) into.accept(shown); });
        });
    }

    /** Shelf art cropped to its emblem, by URL: the Library's next draw uses the same at once. */
    private static final android.util.LruCache<String, Bitmap> EMBLEMS = new android.util.LruCache<String, Bitmap>(8 * 1024 * 1024) {
        @Override protected int sizeOf(String key, Bitmap value) { return Math.max(1, value.getAllocationByteCount()); }
    };

    /** {@code b} cropped to its emblem with a little room (LibraryTiles.emblemBox), read from a 64 px copy; b itself when there is nothing to crop. */
    private static Bitmap toEmblem(Bitmap b) {
        final int probe = 64;
        Bitmap small = Bitmap.createScaledBitmap(b, probe, probe, true);
        int[] px = new int[probe * probe];
        small.getPixels(px, 0, probe, 0, 0, probe, probe);
        int[] box = LibraryTiles.emblemBox(px, probe, probe);
        if (box == null) return b;
        float sx = b.getWidth() / (float) probe, sy = b.getHeight() / (float) probe;
        int l = Math.round(box[0] * sx), t = Math.round(box[1] * sy);
        int w = Math.min(b.getWidth() - l, Math.round((box[2] - box[0]) * sx)), h = Math.min(b.getHeight() - t, Math.round((box[3] - box[1]) * sy));
        return w <= 0 || h <= 0 ? b : Bitmap.createBitmap(b, l, t, w, h);
    }

    private static String cacheKeyOf(String mode, String parent) { return MODE_LIBRARY.equals(mode) ? "lib" : "lvl|" + parent; }

    private void showCached() {
        if (MODE_LIBRARY.equals(mode)) {
            // The shelves home last answered draw at once; the old rows' cache only when there are none.
            String shelves = prefs().getString(SHELVES_KEY, "");
            if (!shelves.isEmpty()) {
                try { drawShelves(new JSONObject(shelves), false); return; } catch (Exception unreadable) { /* the rows below */ }
            }
        }
        String cached = !keptLevel() ? "" : prefs().getString(cacheKey(), "");
        if (cached.isEmpty()) {
            // Fixed-height placeholders, each the real row's height (a part page's compact row
            // or a cover row: DetailLook.slots), so the answer replaces them without the page moving.
            boolean compact = detail() && isPartPage(kind);
            int rowDp = compact ? DetailLook.COMPACT_ROW_DP : ROW_DP;
            int count = detail() ? DetailLook.slots(kind, false).rowsReserved : 6;
            if (video() && detail() && !videoLeafPage()) {
                // A season's or a show's list: the row the page was tapped from said how many; each slot is a row's height.
                boolean seasons = "show".equals(kind);
                int rowH = seasons ? ItemPage.SEASON_ROW_DP : ItemPage.ROW_DP;
                for (int i = 0, n = ItemPage.reservedRows(rowCount); i < n; i++) results.addItem(rowSlot(seasons, rowH));
                status.setText("");
                return;
            }
            for (int i = 0; i < count; i++) {
                // A box where the row's words will be, inset as a flat item's are, in a row's height.
                android.widget.FrameLayout slot = new android.widget.FrameLayout(this);
                slot.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(Space.XS), dp(ListItem.FLAT_INSET_DP), dp(Space.XS));
                View ph = new View(this);
                ph.setBackground(t.round(t.surface, Radius.SMALL));
                slot.addView(ph, new android.widget.FrameLayout.LayoutParams(-1, -1));
                slot.setLayoutParams(new LinearLayout.LayoutParams(-1, dp(rowDp)));
                results.addItem(slot);
            }
            // Words with the placeholders (audit: up to 12 s of wordless boxes), and a second
            // line once home is slow, so a wait never reads as a page with nothing on it.
            status.setText(loadingWords(MODE_LIBRARY.equals(mode), title));
            final int asked = generation;
            main.postDelayed(() -> {
                if (!isFinishing() && keyed.isEmpty() && rows.isEmpty() && asked == generation) status.setText(SLOW_WORDS);
            }, SLOW_AFTER_MS);
            return;
        }
        try { draw(new JSONArray(cached), null, false); } catch (Exception ignored) { }
    }

    static final long SLOW_AFTER_MS = 4_000;
    static final String SLOW_WORDS = "Home is slow to answer · still asking…";

    /** "Loading the library…", "Loading Paradise Lost…". */
    static String loadingWords(boolean library, String title) {
        if (library) return "Loading the library…";
        return title == null || title.trim().isEmpty() ? "Loading…" : "Loading " + title.trim() + "…";
    }

    private void load(int page) {
        final int mine = ++generation;
        pageLoading = false;   // a More page for the level being replaced is dropped when it lands
        final String asked = parent;
        io.execute(() -> {
            JSONObject answer;
            String reason = "";
            // A shelf's first page the Library warmed a moment ago draws at once (ShelfWarm).
            String warm = page == 0 && !MODE_LIBRARY.equals(mode)
                    ? ShelfWarm.fresh(ShelfWarm.key(browseId(kind, asked), videoLevelKind()), SystemClock.elapsedRealtime()) : null;
            try {
                answer = warm != null ? new JSONObject(warm)
                        : new JSONObject(MODE_LIBRARY.equals(mode) ? media.library(WAIT_MS) : media.browse(browseId(kind, asked), page, songbook() ? SONGBOOK_PAGE : 50, videoLevelKind() == null ? WAIT_MS : VideoPage.waitMs(online(), WAIT_MS), videoLevelKind()));
            } catch (Exception failed) {
                answer = null;
                reason = reasonOf(failed);
                Log.w(TAG, "browse failed: " + failed.getClass().getSimpleName());
            }
            JSONObject a = answer;
            String why = reason;
            main.post(() -> { if (mine == generation && !isFinishing() && same(asked, parent)) answered(a, why); });
        });
    }

    /** A few background threads warm the Library's shelves (home builds a cold shelf in seconds; one at a time took half a minute). */
    private static final java.util.concurrent.ExecutorService WARMER = java.util.concurrent.Executors.newFixedThreadPool(ShelfWarm.THREADS, r -> {
        Thread t = new Thread(r, "shelf-warm");
        t.setPriority(Thread.MIN_PRIORITY);
        t.setDaemon(true);
        return t;
    });

    /**
     * What is in view, warm (owner, 2026-12-16: "never a load screen; preload the children of whatever is in view"):
     * each row on screen that opens a page has that page's first answer asked for in the background and held
     * (ShelfWarm), so a tap draws the page at once. Asked when the rows are drawn and when a scroll comes to rest;
     * at most WARM_IN_VIEW rows at a time, none twice while warm, nothing offline.
     */
    private void warmInView() {
        if (!"level".equals(mode) || !online() || rowViews.isEmpty() || isFinishing()) return;
        android.graphics.Rect seen = new android.graphics.Rect();
        List<String[]> asks = new ArrayList<>();
        for (int i = 0; i < rowViews.size() && i < rows.size() && asks.size() < WARM_IN_VIEW; i++) {
            View v = rowViews.get(i);
            if (v == null || !v.isAttachedToWindow() || !v.getGlobalVisibleRect(seen)) continue;
            JSONObject n = rows.get(i);
            String id = n.optString("id");
            if (!id.startsWith("c:") || !n.optBoolean("browsable", true)) continue;
            String childKind = rowKindOf(n);
            String childId = "level".equals(mode) ? TextEdition.opening(this, id) : id;
            String videoKind = ShelfWarm.videoKind(childKind);
            String key = ShelfWarm.key(browseId(childKind, childId), videoKind);
            if (ShelfWarm.warm(key, SystemClock.elapsedRealtime()) || !WARMING.add(key)) continue;
            asks.add(new String[] { browseId(childKind, childId), videoKind, key });
        }
        for (String[] ask : asks) {
            WARMER.execute(() -> {
                try {
                    if (ShelfWarm.warm(ask[2], SystemClock.elapsedRealtime())) return;
                    String answer = media.browse(ask[0], 0, 50, WAIT_MS, ask[1]);
                    JSONObject a = new JSONObject(answer);
                    if (!a.optBoolean("offline") && a.has("items")) ShelfWarm.put(ask[2], answer, SystemClock.elapsedRealtime());
                } catch (Exception skipped) {
                    /* it loads when it is opened, as before */
                } finally {
                    WARMING.remove(ask[2]);
                }
            });
        }
        if (!asks.isEmpty()) Log.i(TAG, "browse.warm-in-view " + asks.size());
    }

    /** Rows warmed at once, at most (the visible screen's worth). */
    private static final int WARM_IN_VIEW = 12;
    /** First pages being asked for now (none asked twice at once). */
    private static final java.util.Set<String> WARMING = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Runnable warmSoon = this::warmInView;

    private void warmWhenStill() {
        main.removeCallbacks(warmSoon);
        main.postDelayed(warmSoon, 250);
    }

    /** Each shelf's first page, asked for now and held (ShelfWarm), so opening a shelf draws its rows at once. */
    private void warmShelves(JSONObject library) {
        JSONArray groups = library.optJSONArray("groups");
        if (groups == null || !online()) return;
        List<String[]> asks = new ArrayList<>();
        for (int g = 0; g < groups.length(); g++) {
            JSONObject group = groups.optJSONObject(g);
            JSONArray tiles = group == null ? null : group.optJSONArray("shelves");
            for (int i = 0; tiles != null && i < tiles.length(); i++) {
                JSONObject tile = tiles.optJSONObject(i);
                if (tile == null || tile.optString("id").isEmpty()) continue;
                String pageKind = tile.optString("pageKind", "library");
                asks.add(new String[] { browseId(pageKind, tile.optString("id")), ShelfWarm.videoKind(pageKind), tile.optString("id") });
            }
        }
        final android.content.SharedPreferences kept = prefs();
        final long started = SystemClock.elapsedRealtime();
        final java.util.concurrent.atomic.AtomicInteger left = new java.util.concurrent.atomic.AtomicInteger(asks.size());
        final java.util.concurrent.atomic.AtomicInteger warmed = new java.util.concurrent.atomic.AtomicInteger();
        for (String[] ask : asks) {
            WARMER.execute(() -> {
                try {
                    String key = ShelfWarm.key(ask[0], ask[1]);
                    if (ShelfWarm.warm(key, SystemClock.elapsedRealtime())) return;
                    String answer = media.browse(ask[0], 0, 50, WAIT_MS, ask[1]);
                    JSONObject a = new JSONObject(answer);
                    if (a.optBoolean("offline") || !a.has("items")) return;
                    ShelfWarm.put(key, answer, SystemClock.elapsedRealtime());
                    // The phone keeps it too: next time this shelf draws at once, even before anything is warm.
                    kept.edit().putString(cacheKeyOf("level", ask[2]), a.optJSONArray("items").toString()).apply();
                    warmed.incrementAndGet();
                } catch (Exception skipped) {
                    /* that shelf loads when it is opened, as before */
                } finally {
                    if (left.decrementAndGet() == 0) {
                        try {
                            UiTelemetry.event("Browse", "browse.shelves_warmed", new JSONObject().put("shelves", asks.size())
                                    .put("warmed", warmed.get()).put("ms", SystemClock.elapsedRealtime() - started));
                        } catch (org.json.JSONException ignored) { }
                    }
                }
            });
        }
    }

    /** Whether this phone has a network that reaches the internet now (true when it cannot tell). */
    @android.annotation.SuppressLint("MissingPermission")
    private boolean online() {
        try {
            android.net.ConnectivityManager cm = getSystemService(android.net.ConnectivityManager.class);
            android.net.NetworkCapabilities c = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
            return c != null && c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (RuntimeException unknown) {
            return true;
        }
    }

    private static boolean same(String a, String b) { return a == null ? b == null : a.equals(b); }

    private void answered(JSONObject answer, String reason) {
        if ((answer == null || !answer.optBoolean("ok", false)) && shelvesShown()) {
            // The Library's tiles stay as they were drawn; the line says the answer is the last one.
            dev.daysidestation.dayside.shellkit.FailureWords.Cause cause = causeOf(answer, reason);
            status.setText(dev.daysidestation.dayside.shellkit.FailureWords.head(cause) + " · showing the last answer");
            return;
        }
        if (answer != null && answer.optBoolean("ok", false) && MODE_LIBRARY.equals(mode)) {
            if (answer.has("groups")) {
                prefs().edit().putString(SHELVES_KEY, answer.toString()).apply();
                drawShelves(answer, true);
                warmShelves(answer);
                return;
            }
            // Home without shelves (an older home, 404) or away: the old rows, unchanged. A home that stopped
            // answering shelves is not drawn from the last shelves again.
            if (!answer.optBoolean("offline", false)) prefs().edit().remove(SHELVES_KEY).apply();
            if (shelvesBox != null) { shelvesBox.removeAllViews(); shelvesBox.setVisibility(View.GONE); shelvesDrawn = ""; }
            JSONArray legacy = answer.optJSONArray("items");
            UiTelemetry.event("Browse", "browse.library", new JSONObject(java.util.Map.of(
                    "source", "legacy", "groups", 0, "shelves", legacy == null ? 0 : legacy.length())));
        }
        if (answer != null && answer.optBoolean("ok", false) && TextEdition.isText(parent)) {
            JSONObject offer = answer.optJSONObject("editions");
            String was = editionsOffer == null ? "" : editionsOffer.toString();
            editionsOffer = offer;
            if (!was.equals(offer == null ? "" : offer.toString())) invalidateOptionsMenu();
        }
        if (answer != null && answer.optBoolean("ok", false) && answer.has("levelWords")) {
            // A shelf page: home's words for its levels (owner, 2026-12-16), kept for when it opens again.
            JSONArray own = answer.optJSONArray("levelWords");
            ownWords = own == null || own.length() == 0 ? null : own;
            JSONArray under = answer.optJSONArray("rowWords");
            rowWords = under == null || under.length() == 0 ? null : under;
            if (ownWords != null) LevelWords.put(this, parent, ownWords);
        }
        if (answer != null && answer.optBoolean("ok", false) && shelfRoot != null) {
            JSONArray tabs = answer.optJSONArray("panels");
            drawPanels(tabs);
            if (tabs != null) prefs().edit().putString(ShelfPanels.tabsKey(shelfRoot), tabs.toString()).apply();
            else prefs().edit().remove(ShelfPanels.tabsKey(shelfRoot)).apply();
        }
        if (answer == null || !answer.optBoolean("ok", false)) {
            // Why home did not answer, in its own words (offline, not answering, not found,
            // refused). The last answer stays on show under it; with none, the page leads to
            // what is on this phone.
            dev.daysidestation.dayside.shellkit.FailureWords.Cause cause = causeOf(answer, reason);
            boolean retry = dev.daysidestation.dayside.shellkit.FailureWords.retryable(cause)
                    || cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.STARTING;
            if (cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.STARTING) whenUp(() -> load(0));
            VideoPage.State pageState = video() ? VideoPage.state(true, false, rows.size(), cause) : null;
            if (pageState == VideoPage.State.LOADING) { status.setText(loadingWords(false, title)); return; }
            if ((pageState == VideoPage.State.NEEDS_CONNECTION || pageState == VideoPage.State.FAILED) && rows.isEmpty()) {
                // Video is not kept on this phone: nothing else to show, so the page says what it needs.
                clearResults();
                status.setText(VideoPage.words(cause));
                if (VideoPage.canTryAgain(cause)) {
                    LinearLayout again = new LinearLayout(this);
                    again.addView(link("Try again", "browse.retry", () -> { status.setText(loadingWords(false, title)); load(0); }));
                    fullRow(again);
                }
                UiTelemetry.event("Browse", "browse.video_away", new JSONObject(java.util.Map.of("kind", kind, "cause", cause.name())));
                return;
            }
            if (!rows.isEmpty()) {
                status.setText(dev.daysidestation.dayside.shellkit.FailureWords.head(cause) + " · showing the last answer" + (retry ? " · Retry" : ""));
                if (retry) status.setOnClickListener(v -> { status.setOnClickListener(null); load(0); });
                return;
            }
            clearResults();
            status.setText(cause == dev.daysidestation.dayside.shellkit.FailureWords.Cause.OFFLINE
                    ? "Offline: this isn't kept on this phone." : dev.daysidestation.dayside.shellkit.FailureWords.line(cause));
            LinearLayout ways = new LinearLayout(this);
            ways.addView(link("On this phone", "browse.offline_kept", () -> DownloadsActivity.open(this)));
            if (retry) ways.addView(link("Retry", "browse.retry", () -> load(0)));
            fullRow(ways);
            return;
        }
        JSONArray items = answer.optJSONArray("items");
        boolean offline = answer.optBoolean("offline");
        if (answer.optJSONObject("level") != null) textLevel = answer.optJSONObject("level");
        // Only home's own answer is remembered: an offline one (what is kept) never replaces it.
        // A video level is never kept: its marks and places are only true now, and offline it says it needs a connection.
        if (!offline && keptLevel()) prefs().edit().putString(cacheKey(), items == null ? "[]" : items.toString()).apply();
        status.setOnClickListener(null);
        if (beforeSearch != null) {
            // A search is on screen: home's fresh answer is what the level goes back to when it ends.
            beforeSearch = new ArrayList<>();
            for (int i = 0; items != null && i < items.length(); i++) if (items.optJSONObject(i) != null) beforeSearch.add(items.optJSONObject(i));
            beforeWindow = 0;
            wholeLevel = null;
            return;
        }
        draw(items == null ? new JSONArray() : items, offline ? causeOf(answer, "") : null, false);
    }

    /** The line every row of a browse level has ("Documentary Series"), which none of them then shows; else "". */
    private String sharedLine() {
        if (!browseLevel()) return "";
        List<String> lines = new ArrayList<>();
        String artist = pageArtist();
        for (JSONObject r : rows) if (LetterIndex.content(r)) lines.add(RowLine.of(kind, r, artist, bookOf(r)));
        return RowLine.same(lines);
    }

    /** The kind a row of this page opens as: its own, else the page's child kind. */
    private String rowKindOf(JSONObject n) {
        // A songbook opens as an album: one cover over its numbered songs.
        if (HymnNumber.isSongbook(n.optString("id"))) return "album";
        String k = MediaKind.normal(n.optString("kind", ""));
        return k.isEmpty() ? childKind(kind, n.optString("id")) : k;
    }

    /**
     * A browse level's rows take the shape their kinds and art call for (LevelShape): posters, covers or two columns
     * of text, in the page's margins; plain rows (into the margins) otherwise. A change of shape draws every row again.
     */
    private void applyShape() {
        if (!browseLevel() || textBook()) return;
        String albumArt = LevelShape.albumArt(rows);
        if (albumArt != null && !video()) {
            // Playable rows that all share one picture are an album: its cover once in the header, its list under it.
            kind = "album";
            if (art.isEmpty()) art = albumArt;
            shape = LevelShape.Shape.ROWS;
            results.itemWidth(ROW_MIN_DP, ROW_MAX_COLUMNS).gutter(WindowClass.of(this).gutterDp()).rowGap(0);
            LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) results.getLayoutParams();
            lp.setMarginStart(-dp(ListItem.FLAT_INSET_DP));
            lp.setMarginEnd(-dp(ListItem.FLAT_INSET_DP));
            results.setLayoutParams(lp);
            clearResults();
            fillHeader();
            UiTelemetry.event("Browse", "browse.level_shape", new JSONObject(java.util.Map.of("shape", "album", "kind", kind, "rows", rows.size(), "page", nz(parent))));
            return;
        }
        List<String> kinds = new ArrayList<>(rows.size());
        for (JSONObject r : rows) kinds.add(rowKindOf(r));
        LevelShape.Shape next = LevelShape.of(rows, kinds);
        if (next == shape) return;
        shape = next;
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) results.getLayoutParams();
        if (LevelShape.grid(shape)) {
            results.itemWidth(LevelShape.minDp(shape), LevelShape.maxColumns(shape)).gutter(LevelShape.GAP_DP)
                    .rowGap(shape == LevelShape.Shape.TEXT ? 0 : LevelShape.ART_ROW_GAP_DP);
            lp.setMarginStart(0);
            lp.setMarginEnd(0);
        } else {
            results.itemWidth(ROW_MIN_DP, ROW_MAX_COLUMNS).gutter(WindowClass.of(this).gutterDp()).rowGap(0);
            lp.setMarginStart(-dp(ListItem.FLAT_INSET_DP));
            lp.setMarginEnd(-dp(ListItem.FLAT_INSET_DP));
        }
        results.setLayoutParams(lp);
        clearResults();
        try {
            UiTelemetry.event("Browse", "browse.level_shape", new JSONObject().put("shape", shape.name().toLowerCase(java.util.Locale.ROOT))
                    .put("kind", kind).put("rows", rows.size()).put("page", nz(parent)));
        } catch (org.json.JSONException ignored) { }
    }

    /**
     * The level's rows. Rows are kept by id: an answer equal to what shows changes nothing,
     * and a changed one updates only its own rows (the A–Z strip and a press in progress stay).
     * {@code away}: why this is what is kept on the phone (null for home's own answer).
     */
    private void draw(JSONArray items, dev.daysidestation.dayside.shellkit.FailureWords.Cause away, boolean append) {
        boolean offline = away != null;
        status.setText(offline ? dev.daysidestation.dayside.shellkit.FailureWords.head(away) + " · showing what's on this phone" : "");
        if (items.length() == 0 && !append) {
            clearResults();
            rows.clear();
            rowViews.clear();
            status.setText(offline ? dev.daysidestation.dayside.shellkit.FailureWords.head(away) + " · nothing is kept on this phone yet."
                    : MODE_LIBRARY.equals(mode) ? "Nothing here yet." : "This is empty.");
            drawRail();
            return;
        }
        // Placeholders or a failure's buttons go; rows already drawn stay where they are.
        if (keyed.isEmpty()) results.removeAllViews();
        if (!append) rows.clear();
        for (int i = 0; i < items.length(); i++) {
            JSONObject n = items.optJSONObject(i);
            if (n != null) rows.add(n);
        }
        // A video level in year order (a decade, a collection) is partitioned by year: the index follows the order.
        if (video() && browseLevel() && beforeSearch == null) {
            List<JSONObject> parted = YearSections.apply(rows);
            rows.clear();
            rows.addAll(parted);
        }
        if (textBook()) refreshTextHeader();
        // A season's begun episode is marked in its row: known before the rows are drawn.
        if (video() && detail() && "season".equals(kind)) seasonButton();
        else if (video() && detail() && "show".equals(kind)) {
            // A show with one season is its season (OneSeason): kept for next time, and this page gives way to it.
            JSONObject only = append || offline ? null : OneSeason.only(rows);
            if (only != null) {
                prefs().edit().putString(OneSeason.KEY + parent, OneSeason.keep(only.optString("id"), System.currentTimeMillis())).apply();
                insteadSeason(only.optString("id"), only.optString("title", ""), only.optString("artUrl", ""), "answer");
                return;
            }
            showArmed();
        }
        LevelWords.note(this, rows, rowWords);
        // A page opened with no picture of its own (a shelf whose tile is a mosaic): its rows' one cover is its cover.
        if (detail() && art.isEmpty() && !video()) {
            String one = LevelShape.albumArt(rows);
            if (one != null) { art = one; fillHeader(); }
        }
        applyShape();
        sameLine = sharedLine();
        if (!keyed.show(rows) && !append) return;   // the same answer: nothing is redrawn
        // A songbook comes a page at a time: a hymn number typed before its page came is looked for again.
        if (songbook() && append && pendingHymn != null) { String typed = pendingHymn; pendingHymn = null; main.post(() -> scrollToHymn(typed)); }
        rowViews.clear();
        rowViews.addAll(keyed.views());
        drawRail();
        main.removeCallbacks(warmSoon);
        main.postDelayed(warmSoon, 400);
        refreshCount();
        // A season's or a show's header says its rows: its facts, and what its button plays.
        // After the rows bind: the scroll to the begun episode waits for their layout (placeFocus).
        if (video() && detail()) { fillHeader(); showFocus(); if (focusLayout == null) revealPositioned("no-focus"); }
        if (progressLine != null && !textBook()) loadProgress();
        if (textPage()) Log.i(TAG, "browse text level " + kind + ": " + rows.size() + " rows" + (offline ? " (offline)" : ""));
        // An artist's album count is the rows once home gives no count of its own.
        if (MediaKind.aboutPerson(kind)) refreshFacts();
    }

    // ── Movies and Shows (Phase B1) ─────────────────────────────────────────

    /** After Mark watched / unwatched: the rows and the page say so at once, without waiting on a list home may still hold fresh. */
    private void videoMarked(List<String> ids, boolean finished) { videoMarked(ids, finished, 0); }

    /** {@code restoreSec}: the place a revert puts back (a mark that did not take must not cost the person their place). */
    private void videoMarked(List<String> ids, boolean finished, long restoreSec) {
        java.util.Set<String> marked = new java.util.HashSet<>(ids);
        boolean changed = false;
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.get(i);
            if (!marked.contains(contentIdOf(r.optString("id"))) || !r.optBoolean("video")) continue;
            try {
                r.put("watched", finished).put("subtitle", VideoHeader.rowWords(r.optString("subtitle", ""), finished));
                if (finished) r.remove("resumeSec"); else if (restoreSec > 0) r.put("resumeSec", restoreSec);
                changed = true;
            } catch (org.json.JSONException ignored) { }
        }
        if (changed) {
            // A season's facts ("12 watched") and its button follow its rows' marks.
            if (video() && detail() && "season".equals(kind)) { seasonButton(); fillHeader(); }
            redrawRows();
        }
        if (videoLeafPage() && marked.contains(contentIdOf(parent))) {
            rowWatched = finished;
            rowResumeSec = finished ? 0 : restoreSec;
            subtitle = VideoHeader.rowWords(subtitle, finished);
            try {
                // The page's own state now answers; home's about has none to say otherwise (and is not asked again: it would only overwrite this).
                if (about == null) about = new JSONObject();
                about.put("watched", finished);
                if (finished) about.remove("resumeSec"); else if (restoreSec > 0) about.put("resumeSec", restoreSec);
            } catch (org.json.JSONException ignored) { }
            markedHere = true;
            fillHeader();
        }
    }

    /** One film, show, season or episode: its cover (a poster, or an episode's still), words, a watched check; a tap opens its page, a long-press its sheet. */
    private View videoRow(JSONObject n) {
        final String id = n.optString("id");
        final String name = n.optString("title", "Untitled");
        final String line = n.optString("subtitle", "");
        final String vk = n.optString("kind", "movie");
        final boolean still = "episode".equals(vk), watched = n.optBoolean("watched");
        boolean playing = isPlayingRow(n);
        if (LevelShape.grid(shape)) {
            View cell = levelCell(n, name, line, n.optString("artUrl", ""), dev.daysidestation.dayside.shellkit.CoverGlyph.of(vk), playing,
                    watched && !"show".equals(vk) && !"season".equals(vk));
            cell.setOnClickListener(v -> {
                if (MediaKind.videoTap(vk) != MediaKind.Tap.OPEN) return;
                UiTelemetry.tag(cell, "browse.open");
                openDetail(n, vk, null);
            });
            attachMenu(cell, MediaKind.videoRowMenu(vk), n);
            UiTelemetry.tag(cell, "browse.video_row");
            cell.setContentDescription(n.optString("spoken", name) + (playing ? ", playing" : ""));
            return cell;
        }
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setClipToOutline(true);
        // A film's, show's or season's poster (2:3), an episode's still (16:9).
        final int w = still ? 96 : 52, h = still ? 54 : 78;
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(img, t, dev.daysidestation.dayside.shellkit.CoverGlyph.of(vk), dp(Math.min(w, h)), dp(6));
        ListItem row = new ListItem(this, t).leading(img, w).headline(name);
        img.getLayoutParams().height = dp(h);
        loadCover(img, n.optString("artUrl", ""), still ? 288 : 156);
        t.style(row.headlineView(), Type.BODY, t.ink, playing);
        row.headlineView().setMaxLines(2);
        if (!line.isEmpty()) row.supporting(line, 1);
        row.setTag(R.id.dayside_browse_row_id, id);
        row.setMinimumHeight(dp(still ? 72 : 88));
        if (watched && !"show".equals(vk) && !"season".equals(vk)) {
            ImageView check = new ImageView(this);
            check.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check);
            check.setImageTintList(ColorStateList.valueOf(t.inkMuted));
            row.trailing(check);
            check.getLayoutParams().width = dp(20);
            check.getLayoutParams().height = dp(20);
        }
        // A video row's tap is its page (MediaKind.videoTap), in a level and in the search results alike.
        row.setOnClickListener(v -> {
            if (MediaKind.videoTap(vk) != MediaKind.Tap.OPEN) return;
            UiTelemetry.tag(row, "browse.open");
            openDetail(n, vk, null);
        });
        attachMenu(row, MediaKind.videoRowMenu(vk), n);
        UiTelemetry.tag(row, "browse.video_row");
        row.describe(n.optString("spoken", name) + (playing ? ", playing" : ""));
        row.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
        return row;
    }

    /** The page's summary under the cover and buttons: three lines, More for the rest. Nothing (no reserved gap) until home gives one. */
    private View videoSummary() {
        String summary = about == null ? "" : about.optString("summary", "");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        if (summary.isEmpty()) return box;
        box.setPadding(0, dp(10), 0, dp(2));
        TextView text = t.text(this, summary, Type.BODY, t.ink, false);
        text.setMaxLines(3);
        text.setEllipsize(TextUtils.TruncateAt.END);
        box.addView(text);
        if (summary.length() > 140) {
            TextView more = link("More", "browse.summary_more", null);
            more.setTextColor(t.inkMuted);
            more.setOnClickListener(v -> {
                boolean open = text.getMaxLines() <= 3;
                action(open ? "summary_more" : "summary_less");
                text.setMaxLines(open ? Integer.MAX_VALUE : 3);
                text.setEllipsize(open ? null : TextUtils.TruncateAt.END);
                more.setText(open ? "Less" : "More");
            });
            box.addView(more);
        }
        return box;
    }

    // ── A–Z ─────────────────────────────────────────────────────────────────

    /**
     * The A–Z rail (owner, 2026-12-15): only on a level that reads in title order (an index follows the order: on a
     * list by year or in a curated order the letters are scattered and the rail would point at the first of each).
     * Longer than what is loaded, every letter, and a letter not loaded yet is read from home (railWhole); all
     * loaded, at 40 rows or more, the letters its rows start with. None on a detail page or the Hymns page.
     */
    private void drawRail() {
        if (songbook()) {
            // A songbook: its numbers, not letters (NumberIndex), once the whole book is loaded and in number order.
            NumberIndex.Numbers ns = NumberIndex.of(rows);
            boolean on = beforeSearch == null && NumberIndex.usable(ns) && !LetterIndex.more(rows, windowStart);
            rail.setVisibility(View.GONE);
            numberRows = on ? ns.row : new int[0];
            if (on) numberRail.numbers(ns.number);
            numberRail.setVisibility(on ? View.VISIBLE : View.GONE);
            results.setPaddingRelative(0, results.getPaddingTop(), on ? dp(32) : 0, results.getPaddingBottom());
            return;
        }
        numberRail.setVisibility(View.GONE);
        // A list partitioned by year is in year order: titles within a year read A–Z, but the level does not.
        boolean whole = browseLevel() && beforeSearch == null && LetterIndex.wholeLevel(rows, windowStart) && !YearSections.present(rows);
        boolean[] present = LetterIndex.present(rows);
        int letters = 0;
        for (boolean b : present) if (b) letters++;
        boolean loadedOnly = "level".equals(mode) && beforeSearch == null && !detail() && !songbook() && !whole && rows.size() >= LetterIndex.MIN_ROWS && letters >= 3
                && LetterIndex.sorted(rows) && !YearSections.present(rows);
        railWhole = whole;
        boolean show = whole || loadedOnly;
        if (show) {
            if (whole) java.util.Arrays.fill(present, true);
            rail.letters(present);
        }
        rail.setVisibility(show ? View.VISIBLE : View.GONE);
        // The rows keep clear of the rail (flat rows reach into the margin it sits in).
        results.setPaddingRelative(0, results.getPaddingTop(), !show ? 0 : LevelShape.grid(shape) ? dp(Space.S) : dp(24), results.getPaddingBottom());
    }

    /** The finger on the number rail: the bubble shows the song's number, and the list goes to it as the finger moves. */
    private void onRailNumber(int rank, float y, boolean done) {
        if (rank < 0 || rank >= numberRows.length) { railBubble.setVisibility(View.GONE); return; }
        railBubble.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 22);
        railBubble.setText(String.valueOf(numberRail.numberAt(rank)));
        railBubble.setTranslationY(Math.max(0, Math.min(numberRail.getHeight() - dp(64), y - dp(32))));
        railBubble.setVisibility(done ? View.GONE : View.VISIBLE);
        int i = numberRows[rank];
        if (i < rowViews.size()) scroller.scrollTo(0, Math.max(0, results.getTop() + rowViews.get(i).getTop() - dp(Space.S)));
        if (done) action("numbers");
    }

    /** The finger on the rail: the bubble shows the letter; the list goes there (a letter not loaded once the finger rests or lifts). */
    private void onRailLetter(int index, float y, boolean done) {
        main.removeCallbacks(railSeek);
        if (index < 0) { railBubble.setVisibility(View.GONE); railPending = -1; return; }
        char c = LetterIndex.LETTERS.charAt(index);
        railBubble.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 32);
        railBubble.setText(String.valueOf(c));
        railBubble.setTranslationY(Math.max(0, Math.min(rail.getHeight() - dp(64), y - dp(32))));
        railBubble.setVisibility(done ? View.GONE : View.VISIBLE);
        if (scrollToLetter(c)) { railPending = -1; return; }
        railPending = index;
        if (done) railSeek.run(); else main.postDelayed(railSeek, 300);
    }

    /**
     * Scrolls to the letter's first row when it is among the rows loaded (or, on a whole level, when the rows show it
     * has none: the next letter's). False when it has to be read from home first.
     */
    private boolean scrollToLetter(char c) {
        int i = railWhole ? LetterIndex.firstAtOrAfter(rows, c) : LetterIndex.firstUnder(rows, c);
        if (railWhole) {
            boolean moreAfter = !rows.isEmpty() && rows.get(rows.size() - 1).optString("id").startsWith("m:");
            if (c == '#' && windowStart > 0) return false;
            if (i < 0 && moreAfter) return false;
            // The window's first row may not be where its letter starts (unless it was read for that letter).
            if (i >= 0 && i == LetterIndex.firstContent(rows) && windowStart > 0 && windowLetter != c) return false;
            if (i < 0) i = rows.size() - 1;
        }
        if (i < 0 || i >= rowViews.size()) return i < 0 && !railWhole;
        View row = rowViews.get(i);
        scroller.scrollTo(0, Math.max(0, results.getTop() + row.getTop() - dp(Space.S)));
        return true;
    }

    /** A letter not loaded: the payload finds where it starts in the whole level (LevelSeek), and the list is read from there. */
    private void seekLetter(char c) {
        railPending = -1;
        action("az");
        if (c == '#') { readWindow(0, c); return; }
        final int mine = generation;
        final String asked = parent;
        status.setText("Finding " + c + "…");
        io.execute(() -> {
            int skip = -1;
            try {
                JSONObject a = new JSONObject(media.seek(asked, String.valueOf(c), WAIT_MS));
                if (a.optBoolean("ok")) skip = a.optInt("skip", -1);
            } catch (Exception failed) {
                Log.w(TAG, "seek failed: " + failed.getClass().getSimpleName());
            }
            final int at = skip;
            main.post(() -> {
                if (mine != generation || isFinishing() || !same(asked, parent)) return;
                if (at < 0) { status.setText(dev.daysidestation.dayside.shellkit.FailureWords.line(dev.daysidestation.dayside.shellkit.FailureWords.Cause.HOME_SLOW)); return; }
                readWindow(at, c);
            });
        });
    }

    /** The level read from title {@code skip} (a letter's first): an Earlier row over it, its page, its More. */
    private void readWindow(int skip, char letter) {
        final int mine = ++generation;
        pageLoading = false;
        final String asked = parent;
        io.execute(() -> {
            JSONObject answer;
            try { answer = new JSONObject(media.browse(LetterIndex.pageId(asked, skip), 0, LetterIndex.PAGE, WAIT_MS, videoLevelKind())); }
            catch (Exception failed) { answer = null; }
            JSONObject a = answer;
            main.post(() -> {
                if (mine != generation || isFinishing() || !same(asked, parent)) return;
                if (a == null || !a.optBoolean("ok")) {
                    status.setText(dev.daysidestation.dayside.shellkit.FailureWords.line(causeOf(a, "")));
                    return;
                }
                JSONArray page = new JSONArray();
                if (skip > 0) page.put(LetterIndex.earlierRow(asked, skip));
                JSONArray items = a.optJSONArray("items");
                for (int i = 0; items != null && i < items.length(); i++) page.put(items.opt(i));
                windowStart = skip;
                windowLetter = letter;
                draw(page, a.optBoolean("offline") ? causeOf(a, "") : null, false);
                // The letter's first row at the top (under the Earlier row's place).
                scroller.post(() -> {
                    int first = LetterIndex.firstContent(rows);
                    if (first >= 0 && first < rowViews.size()) scroller.scrollTo(0, Math.max(0, results.getTop() + rowViews.get(first).getTop() - dp(Space.S)));
                });
                try { UiTelemetry.event("Browse", "browse.az_seek", new JSONObject().put("letter", String.valueOf(letter)).put("skip", skip)); } catch (org.json.JSONException ignored) { }
            });
        });
    }

    /** Scrolling up near the top of a window read from a letter: the page before it, so the list goes on up. */
    private void earlierPageIfNear(int y) {
        if (pageLoading || rows.isEmpty() || !rows.get(0).optBoolean("earlier")) return;
        if (y < scroller.getHeight()) loadEarlier(rows.get(0));
    }

    /**
     * The page before a window, put over it; the list is moved down by what came, so the rows on screen stay where
     * they are. The Earlier row stays until its page lands (no jump while it loads).
     */
    private void loadEarlier(JSONObject earlier) {
        pageLoading = true;
        final int mine = generation;
        final String asked = parent;
        final int from = earlier.optInt("start", 0);
        io.execute(() -> {
            JSONObject answer;
            try { answer = new JSONObject(media.browse(earlier.optString("id"), 0, LetterIndex.PAGE, WAIT_MS, videoLevelKind())); }
            catch (Exception failed) { answer = null; }
            JSONObject a = answer;
            main.post(() -> {
                if (mine != generation || isFinishing() || !same(asked, parent)) return;
                pageLoading = false;
                if (a == null || !a.optBoolean("ok")) return;
                java.util.Set<String> have = new java.util.HashSet<>();
                for (JSONObject r : rows) have.add(r.optString("id"));
                List<JSONObject> before = new ArrayList<>();
                if (from > 0) before.add(LetterIndex.earlierRow(asked, from));
                JSONArray items = a.optJSONArray("items");
                for (int i = 0; items != null && i < items.length(); i++) {
                    JSONObject n = items.optJSONObject(i);
                    if (n == null || n.optString("id").startsWith("m:") || have.contains(n.optString("id"))) continue;
                    before.add(n);
                }
                int first = LetterIndex.firstContent(rows);
                final View anchor = first >= 0 && first < rowViews.size() ? rowViews.get(first) : null;
                final int anchorTop = anchor == null ? 0 : anchor.getTop();
                rows.remove(0);
                rows.addAll(0, before);
                windowStart = from;
                windowLetter = 0;
                keyed.show(rows);
                rowViews.clear();
                rowViews.addAll(keyed.views());
                if (anchor != null) {
                    results.getViewTreeObserver().addOnPreDrawListener(new android.view.ViewTreeObserver.OnPreDrawListener() {
                        @Override public boolean onPreDraw() {
                            results.getViewTreeObserver().removeOnPreDrawListener(this);
                            scroller.scrollBy(0, anchor.getTop() - anchorTop);
                            return true;
                        }
                    });
                }
                drawRail();
            });
        });
    }

    // ── a book: progress, speed, finished ────────────────────────────────────

    private List<String> trackIds() {
        List<String> ids = new ArrayList<>();
        for (JSONObject r : rows) {
            String cid = contentIdOf(r.optString("id"));
            if (r.optString("id").startsWith("p:") && !cid.isEmpty()) ids.add(cid);
        }
        return ids;
    }

    /**
     * Every part of this book, not only the loaded rows (audit: a book of more than 50 parts
     * counted its first page): the loaded ids, then home's further pages while each is full.
     * Off the main thread.
     */
    private List<String> allPartIds(List<String> loaded) {
        return allPartIds(loaded, null);
    }

    /** @param lengths filled with each part's length (seconds) as home's rows give it, when not null */
    private List<String> allPartIds(List<String> loaded, java.util.Map<String, Long> lengths) {
        List<String> ids = new ArrayList<>(loaded);
        int pageSize = 50;
        for (int page = Math.max(1, loaded.size() / pageSize); ids.size() >= page * pageSize && page < 40; page++) {
            JSONArray items;
            try { items = new JSONObject(media.browse(browseId(kind, parent), page, pageSize, WAIT_MS)).optJSONArray("items"); }
            catch (Exception noMore) { break; }
            int before = ids.size();
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject row = items.optJSONObject(i);
                String id = row == null ? "" : row.optString("id");
                String cid = contentIdOf(id);
                if (id.startsWith("p:") && !cid.isEmpty() && !ids.contains(cid)) ids.add(cid);
                if (lengths != null && id.startsWith("p:") && row.optLong("durationSec", 0) > 0) lengths.put(cid, row.optLong("durationSec"));
            }
            if (ids.size() == before) break;
        }
        return ids;
    }

    /** Each loaded part's length (seconds), from its row. */
    private java.util.Map<String, Long> partLengths() {
        java.util.Map<String, Long> out = new java.util.HashMap<>();
        for (JSONObject r : rows) {
            String id = r.optString("id");
            if (id.startsWith("p:") && r.optLong("durationSec", 0) > 0) out.put(contentIdOf(id), r.optLong("durationSec"));
        }
        return out;
    }

    private void loadProgress() {
        final List<String> loaded = trackIds();
        if (loaded.isEmpty()) return;
        final java.util.Map<String, Long> lengths = partLengths();
        io.execute(() -> {
            final List<String> ids = allPartIds(loaded, lengths);
            JSONObject p = null, reply = null;
            String reason = "";
            try { reply = new JSONObject(media.progress(ids, WAIT_MS)); p = reply.optJSONObject("progress"); }
            catch (Exception e) { reason = reasonOf(e); }
            JSONObject got = p, said = reply;
            String why = reason;
            main.post(() -> {
                if (isFinishing() || progressLine == null) return;
                partPlaces = got;
                progressLine.setText(progressWords(ids, lengths, got, progressUnavailable(causeOf(said, why))));
                // The whole book's parts, not only the loaded page of them.
                long total = 0;
                for (String id : ids) total += lengths.containsKey(id) ? lengths.get(id) : 0;
                showCount(ids.size(), total);
            });
        });
    }

    /** "2 h 10 min left · 34 %", "Finished", or "Not started" from the parts' progress (seconds). */
    static String progressWords(List<String> ids, JSONObject progress) {
        return progressWords(ids, null, progress, "Progress isn't available offline");
    }

    /** The progress line when home gave none, by why. */
    static String progressUnavailable(dev.daysidestation.dayside.shellkit.FailureWords.Cause cause) {
        switch (cause) {
            case OFFLINE: return "Progress isn't available offline";
            case STARTING: return "Progress shows once started up";
            default: return "Progress: " + dev.daysidestation.dayside.shellkit.FailureWords.line(cause);
        }
    }

    static String progressWords(List<String> ids, JSONObject progress, String unavailable) {
        return progressWords(ids, null, progress, unavailable);
    }

    /**
     * What is left of the whole book from its place, at 1× (BookLeft, TimeLeft: one rule with
     * the author's row, Continue and Now playing), and how far in.
     *
     * @param lengths     each part's length from its row (a part with no place counts whole)
     * @param unavailable the line when there is no progress answer (why home did not answer)
     */
    static String progressWords(List<String> ids, java.util.Map<String, Long> lengths, JSONObject progress, String unavailable) {
        if (progress == null) return unavailable;
        BookLeft b = BookLeft.of(ids, lengths, progress);
        if (!b.started) return "Not started";
        if (b.finished) return "Finished";
        return dev.daysidestation.dayside.shellkit.TimeLeft.words(b.leftSec) + " · " + b.percent + " %";
    }

    private SharedPreferences speeds() { return getSharedPreferences(LongFormPolicy.PREFS, MODE_PRIVATE); }

    private String speedKey() { return LongForm.speedKey(null, title); }

    /** The speed chosen in this page's sheet, shown until the page is opened again (home is told off the main thread). */
    private Float chosenSpeed;

    /** The book's speed: chosen here, else home's last answer for it (SettingsCache), else this phone's memory from before. */
    private float bookSpeed() {
        if (chosenSpeed != null) return chosenSpeed;
        Float home = SettingsCache.get(this).get(speedKey());
        if (home != null) return LongForm.clampSpeed(home);
        SharedPreferences p = speeds();
        float fallback = p.getFloat(LongForm.DEFAULT_KEY, 1f);
        return LongForm.clampSpeed(p.getFloat("speed:" + speedKey(), fallback));
    }

    /**
     * The book's speed in the speed sheet (D19). It applies to this book's collection only: when the
     * sheet closes the last speed is posted to home's settings layer as the choice for the book (its
     * first part names it, the key home plays it by), and kept on this phone only when home did not
     * save it (ContextSpeed.record).
     */
    private void chooseSpeed(View anchor) {
        final float before = bookSpeed();
        SpeedControl.sheet(this, anchor, before, SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, pageWords()), s -> {
            chosenSpeed = LongForm.clampSpeed(s);
            action("speed");
        }).onClose(() -> {
            Float s = chosenSpeed;
            if (s != null && Math.abs(s - before) >= 0.001f) postSpeed(s);
            fillHeader();
        });
    }

    private void postSpeed(float s) {
        String first = "";
        for (JSONObject r : rows) if (r.optString("id").startsWith("p:")) { first = contentIdOf(r.optString("id")); break; }
        final ContextSpeed.Item book = new ContextSpeed.Item(first, "", speedKey(), true, false);
        final android.content.Context app = getApplicationContext();
        final SharedPreferences local = speeds();
        io.execute(() -> ContextSpeed.record(book, s, new PayloadSettings(media), SettingsCache.get(app), new PrefsSpeedMemory(local)));
    }

    /** The place the row or page for the first of {@code ids} holds, for a revert. */
    private long rowResumeSecOf(List<String> ids) {
        if (videoLeafPage() && ids.contains(contentIdOf(parent))) return rowResumeSec;
        for (JSONObject r : rows) if (!ids.isEmpty() && ids.get(0).equals(contentIdOf(r.optString("id")))) return r.optLong("resumeSec", 0);
        return 0;
    }

    /** Marks {@code ids} finished (or not): the whole book, its parts up to one, or one lecture. */
    private void markFinished(List<String> ids, boolean finished, String what, boolean ask) {
        markFinished(ids, finished, what, ask, false);
    }

    /** @param wholeBook every part of the book, read from home when more than the loaded rows */
    private void markFinished(List<String> ids, boolean finished, String what, boolean ask, boolean wholeBook) {
        if (ids.isEmpty()) { QueueSnackbar.show(this, "Open the book's parts first", null); return; }
        Runnable run = () -> {
            action(finished ? "mark_finished" : "mark_unfinished");
            final int[] n0 = { 0 };
            // A video's check and Mark words change at once and go back if home did not take it.
            final long placeBefore = video() ? rowResumeSecOf(ids) : 0;
            if (video()) videoMarked(ids, finished);
            io.execute(() -> {
                String line;
                try {
                    List<String> use = wholeBook ? allPartIds(ids) : ids;
                    int n = new JSONObject(media.markFinished(use, finished, WAIT_MS)).optInt("marked");
                    n0[0] = n;
                    // The row shows it marked; only a failure is said.
                    line = n > 0 ? null : "Could not mark it";
                } catch (Exception e) { line = "Can't reach home"; }
                String said = line;
                final int done = n0[0];
                main.post(() -> {
                    if (isFinishing()) return;
                    if (said != null) QueueSnackbar.show(this, said, null);
                    if (video()) { if (done <= 0) videoMarked(ids, !finished, placeBefore); }
                    else loadProgress();
                });
            });
        };
        if (!ask) { run.run(); return; }
        new AlertDialog.Builder(this, DaysideTheme.alert()).setTitle(what == null || what.trim().isEmpty() ? "Mark finished?" : "Mark " + what + " finished?")
                .setMessage("It leaves Continue listening on every screen.").setPositiveButton("Mark finished", (d, w) -> run.run())
                .setNegativeButton("Cancel", null).show();
    }

    /** Your playlists (the Play tab's tiles and the widget picker's list): this album or playlist, shuffled for a playlist. */
    private void addToYourPlaylists() {
        String cid = contentIdOf(parent);
        dev.daysidestation.dayside.shellkit.DrivingRadioSettings s = new dev.daysidestation.dayside.shellkit.DrivingRadioSettings(this);
        if (s.isStaged(cid)) { QueueSnackbar.show(this, "Already in Your playlists", null); return; }
        s.stage(cid, title, kind.startsWith("playlist"));
        if (!art.isEmpty()) s.setArt(cid, art);
        action("add_to_playlists");
        QueueSnackbar.show(this, "Added to Your playlists", null);
    }

    /**
     * The id a level is read by. A playlist reached by its own id (a tile, a link) is read
     * through the list catalog (a:0|<id>), as the car reads it: as a container it lists itself.
     */
    static String browseId(String kind, String parent) {
        if (kind != null && (kind.startsWith("playlist") || kind.equals("station")) && parent != null && parent.startsWith("c:")) return "a:0|" + contentIdOf(parent);
        return parent;
    }

    /** The content id inside a media id: c:<id>, p:<id>|<list>, or the id itself. */
    static String contentIdOf(String mediaId) {
        if (mediaId == null) return "";
        String s = mediaId;
        // a:<skip>|<id> and s:<skip>|<id> (the list catalog) carry the id after the bar.
        if ((s.startsWith("a:") || s.startsWith("s:") || s.startsWith("m:")) && s.indexOf('|') > 0) return s.substring(s.indexOf('|') + 1);
        if (s.startsWith("c:") || s.startsWith("p:")) s = s.substring(2);
        int bar = s.indexOf('|');
        return bar >= 0 ? s.substring(0, bar) : s;
    }

    /** What a row opened from a level is (MediaKind.childKind). */
    static String childKind(String parentKind, String id) { return MediaKind.childKind(parentKind, id); }

    // ── a detail page's header ──────────────────────────────────────────────

    /** The collection itself, as the player and Keep take it (c:<id>), whatever id reached this page. */
    private String self() {
        // A film's or an episode's page is a leaf (p:<id>): it plays as itself, never as a container.
        if (video() && parent.startsWith("p:")) return parent;
        return parent.startsWith("c:") ? parent : "c:" + contentIdOf(parent);
    }

    /** The header's cover or portrait, square. */
    private static final int COVER_DP = 132;

    /**
     * The header (2026-11-27, after Plexamp's album page): on the library's first level a line;
     * on a detail page the cover or portrait on the left and, right of it, a collection's
     * by-line (an album's artist opens the artist), a book's progress, the primary circular
     * button tinted from the cover (DetailLook.playFill) and a row of the secondary icons and
     * ⋮. The page's name is in the top bar. A person's page has the facts and the summary right
     * of the portrait (clamped to the lines that fit; More opens the rest below, full width) and
     * the action row (round play with "Continue <book>", ⋮) under it. Then the neighbours.
     */
    private void fillHeader() {
        headerBox.removeAllViews();
        headerBox.setPadding(0, dp(8), 0, dp(4));
        // The Library has no header line (phone 395): its group headings say what it holds, and nothing over them.
        if (MODE_LIBRARY.equals(mode)) { headerBox.setPadding(0, 0, 0, 0); return; }
        if (!detail()) {
            // A level with nothing over its rows reserves nothing either.
            if (headerBox.getChildCount() == 0) headerBox.setPadding(0, 0, 0, 0);
            return;
        }
        if (videoLeafPage()) { itemHeader(); return; }
        if (video()) { seasonHeader(); return; }
        boolean person = MediaKind.aboutPerson(kind);
        JSONObject cont = about == null ? null : about.optJSONObject("continue");
        // A scripture book is Resume once a chapter is begun, Play before; an audiobook always resumes its place.
        boolean bookStarted = textBook() ? ChapterGrid.started(textLevel, rows) : "book".equals(kind);
        MediaKind.ActionSet set = MediaKind.actions(kind, bookStarted || cont != null || (video() && VideoHeader.started(about, pageWatched(), rowResumeSec)), textBook());

        // A person's page while home's about is on its way: the facts, the summary and the
        // Continue row keep their places (no jump when it lands, 2026-11-27).
        boolean loading = person && about == null && !aboutAnswered;
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.TOP);
        ImageView cover = new ImageView(this);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setClipToOutline(true);
        // A film's, show's or season's cover is a poster (2:3); an episode's a still (16:9).
        final boolean still = "episode".equals(kind);
        final int coverW = video() ? (still ? 132 : 88) : COVER_DP, coverH = video() ? (still ? 74 : COVER_DP) : COVER_DP;
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(cover, t, dev.daysidestation.dayside.shellkit.CoverGlyph.of(kind), dp(Math.min(coverW, coverH)), dp(8));
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        top.addView(cover, new LinearLayout.LayoutParams(dp(coverW), dp(coverH)));
        String portrait = about == null ? "" : about.optString(video() ? "art" : "portrait", "");
        loadHeaderCover(cover, !portrait.isEmpty() && (person || art.isEmpty()) ? portrait : art);
        LinearLayout side = new LinearLayout(this);
        side.setOrientation(LinearLayout.VERTICAL);
        side.setPadding(dp(14), 0, 0, 0);
        TextView rest = null;
        if (person) rest = personSide(side, loading);
        else collectionSide(side, set, cont);
        // A person's side is the portrait's height exactly: what arrives later moves nothing below it.
        top.addView(side, new LinearLayout.LayoutParams(0, person ? dp(COVER_DP) : -2, 1));
        headerBox.addView(top);
        if (armActive() && !person) headerBox.addView(armedRow());
        if (video()) headerBox.addView(videoSummary());
        if (rest != null) headerBox.addView(rest);
        if (person) {
            // With no summary beside the portrait, its actions take that empty column: the list starts
            // a row higher (a book of poems, an author home knows nothing about).
            boolean bare = !loading && (about == null || about.optString("summary", "").isEmpty());
            View actions = personActions(set, cont, loading);
            if (bare && side.getChildCount() <= 1) side.addView(actions, new LinearLayout.LayoutParams(-1, -2));
            else headerBox.addView(actions);
        }
        if (neighbours.pages()) headerBox.addView(neighbourLine());
        else if (neighboursPending) {
            // Now playing's album line asked for the artist's albums: their line's place is kept.
            View held = new View(this);
            headerBox.addView(held, new LinearLayout.LayoutParams(-1, dp(36 + 8)));
        }
        if (progressLine != null && !rows.isEmpty() && !textBook()) loadProgress();
    }

    // ── a film's or an episode's page (ItemPage) ────────────────────────────

    /** The bar's course name (muted), and the actions ⋮ offers (as the page last drew them). */
    private TextView barCourse;
    /** The course or show over this page (the series' name, else the show's): a season opened from here is under it. */
    private String courseWords = "";
    /** The page's big title (beside or under the art); the bar's title shows only once it scrolls off (CollapsingTitle). */
    private View bigTitle;
    private boolean barTitleShown;

    /** The bar's title fades in once the big title has scrolled off, and out when it is back (CollapsingTitle). */
    private void collapseTitle() {
        if (barCourse == null) return;
        boolean has = bigTitle != null && bigTitle.isAttachedToWindow() && bigTitle.isShown();
        int[] at = new int[2], top = new int[2];
        if (has) bigTitle.getLocationOnScreen(at);
        page.getLocationOnScreen(top);
        boolean show = CollapsingTitle.barShows(has, at[1] + (has ? bigTitle.getHeight() : 0), top[1]);
        if (show == barTitleShown) return;
        barTitleShown = show;
        barCourse.animate().cancel();
        // Never a blank bar: while the big title is on screen the bar names where Back goes
        // (muted); once it scrolls away the bar takes this page's own title.
        String back = backTitle();
        if (back.isEmpty()) { barCourse.animate().alpha(show ? 1f : 0f).setDuration(CollapsingTitle.FADE_MS).start(); return; }
        barCourse.animate().alpha(0f).setDuration(CollapsingTitle.FADE_MS / 2).withEndAction(() -> {
            barTitleLook(show, back);
            barCourse.animate().alpha(1f).setDuration(CollapsingTitle.FADE_MS / 2).start();
        }).start();
    }

    /** The page Back returns to, by name ("" when it came from nowhere named). */
    private String backTitle() {
        String from = getIntent().getStringExtra(EXTRA_FROM_TITLE);
        return from == null ? "" : from.trim();
    }

    /** The bar's words: this page's title in ink, or where Back goes, muted. */
    private void barTitleLook(boolean own, String back) {
        barCourse.setText(own ? title : back);
        barCourse.setTextColor(own ? t.ink : t.inkMuted);
    }

    /** {@code name} is this page's big title: the bar's title hides while it is on screen. */
    private void bigTitle(TextView name) {
        bigTitle = name;
        barTitleShown = false;
        if (barCourse != null) {
            barCourse.animate().cancel();
            String back = backTitle();
            barTitleLook(back.isEmpty(), back);
            barCourse.setAlpha(back.isEmpty() ? 0f : 1f);
        }
        name.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> collapseTitle());
    }
    private MediaKind.ActionSet leafSet;
    /** The season's episodes for "In this course", in order, and the season they were asked for ("" for none yet). */
    private final List<JSONObject> courseRows = new ArrayList<>();
    private String courseFor = "";
    /** The speed home remembers for this item's course (-1: not known), and the item it was asked for. */
    private float leafRate = -1f;
    /** Home's quality answer for the page's course (askRate): its rungs for the HOW sheet; null until it answers. */
    private ContextQuality.Answer leafQuality;
    private String rateFor = "";
    /** The player target the primary said Open player for when drawn ("" for none). */
    private String inPlayerShown = "";

    /** The bar of a film's or an episode's page: the course, muted, then ⋮ (48 dp). Back is the bar's own. */
    private ImageButton barMore;

    /** The bar's ⋮ only when it holds something. */
    private void showBarMore(boolean any) { if (barMore != null) barMore.setVisibility(any ? View.VISIBLE : View.INVISIBLE); }

    private View itemBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        // Back and the words beside it: one target, the whole bar left of ⋮ at the bar's full height, one ripple.
        LinearLayout back = new LinearLayout(this);
        back.setGravity(Gravity.CENTER_VERTICAL);
        back.setMinimumHeight(dp(ItemPage.BAR_DP));
        back.setBackground(t.pressable(null));
        ImageView arrow = new ImageView(this);
        android.content.res.TypedArray up = obtainStyledAttributes(new int[] { android.R.attr.homeAsUpIndicator });
        arrow.setImageDrawable(up.getDrawable(0));
        up.recycle();
        arrow.setImageTintList(ColorStateList.valueOf(t.ink));
        arrow.setScaleType(ImageView.ScaleType.CENTER);
        arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        back.addView(arrow, new LinearLayout.LayoutParams(dp(56), dp(ItemPage.BAR_DP)));
        barCourse = t.text(this, "", Type.BODY, t.inkMuted, false);
        sp(barCourse, ItemPage.SECONDARY_SP);
        barCourse.setSingleLine(true);
        barCourse.setEllipsize(TextUtils.TruncateAt.END);
        barCourse.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        back.addView(barCourse, new LinearLayout.LayoutParams(0, -2, 1));
        back.setContentDescription(ItemPage.backSpoken(getIntent().getStringExtra(EXTRA_FROM_TITLE)));
        back.setOnClickListener(v -> { action("back"); finish(); });
        UiTelemetry.tag(back, "browse.back");
        barBack = back;
        bar.addView(back, new LinearLayout.LayoutParams(0, dp(ItemPage.BAR_DP), 1));
        ImageButton more = iconButton(R.drawable.dayside_np_more, "More actions for " + title);
        barMore = more;
        more.setImageTintList(ColorStateList.valueOf(t.ink));
        more.setOnClickListener(v -> {
            MediaKind.ActionSet set = leafSet != null ? leafSet : MediaKind.actions(kind, false);
            more.setContentDescription("More actions for " + title);
            overflow(v, set.overflow);
        });
        UiTelemetry.tag(more, "browse.overflow");
        bar.addView(more, new LinearLayout.LayoutParams(dp(ItemPage.TARGET_DP), dp(ItemPage.TARGET_DP)));
        return bar;
    }

    /** The bar's Back target (frame log). */
    private View barBack;
    /** The page a detail page was opened from, by its title: Back's "Back to <title>". */
    static final String EXTRA_FROM_TITLE = "fromTitle", EXTRA_ROW_COUNT = "rowCount";
    /** The Browse page that opened this one (its parent id): a swipe up goes back to it, else opens the parent by route. */
    static final String EXTRA_FROM_PAGE = "fromPage";
    /** The tapped row's count of children (episodes, seasons), 0 when it did not say. */
    private int rowCount;

    private static TextView sp(TextView v, int sp) {
        v.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, sp);
        return v;
    }

    /** The player target holding this page's item now ("local" or a screen's id), "" for none. */
    private String inPlayerTarget() {
        String cid = contentIdOf(parent);
        if (cid.isEmpty()) return "";
        dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry local = dev.daysidestation.dayside.shellkit.NowPlayingNote.forTarget(NowPlayingActivity.LOCAL);
        if (local != null && cid.equals(contentIdOf(local.mediaId))) return local.target;
        dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry e = dev.daysidestation.dayside.shellkit.NowPlayingNote.current();
        return e != null && cid.equals(contentIdOf(e.mediaId)) ? e.target : "";
    }

    /** The season this episode is in, as a content id ("plex:643859"): home's about, else the list it was opened from; "" for none. */
    private String seasonOf() {
        String own = about == null ? "" : about.optString("seasonId", "");
        if (!own.isEmpty()) return own;
        int bar = parent == null ? -1 : parent.indexOf('|');
        return "episode".equals(kind) && bar > 0 && parent.startsWith("p:") ? parent.substring(bar + 1) : "";
    }

    /**
     * A film's or an episode's page, top to bottom (ItemPage): the artwork edge to edge at its own shape,
     * straight under the bar, the resume place along its foot (a film's poster at the start, the words beside
     * it); the title in full; the episode line, its season a link; the facts; one labelled primary with Play
     * on… beside it; the description; In this course.
     */
    private void itemHeader() {
        int inset = dp(ItemPage.insetDp(WindowClass.of(this).marginDp()));
        headerBox.setPaddingRelative(inset, 0, inset, dp(ItemPage.GAP_BETWEEN_GROUPS_DP));
        final boolean watched = pageWatched();
        final long resume = VideoHeader.resumeSec(about, rowResumeSec, watched);
        final long duration = about == null ? 0 : about.optLong("durationSec", 0);
        final boolean episode = "episode".equals(kind);
        SeriesLine series = about == null ? null : SeriesLine.parse(about.optJSONObject("series"));
        leafSet = MediaKind.actions(kind, resume > 0);
        showBarMore(!leafSet.overflow.isEmpty());

        // The bar: the page's title, shown only once the big one scrolls off (bigTitle, CollapsingTitle).
        if (barCourse != null) {
            courseWords = series != null && !series.title.isEmpty() ? series.title : about == null ? "" : about.optString("show", "");
        }

        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        TextView name = sp(t.text(this, title, Type.TITLE, t.ink, true), ItemPage.TITLE_SP);
        // Held until the page knows whether it stands for its show (knownShow): its place kept, nothing shown.
        if (titleHeld) name.setVisibility(View.INVISIBLE);
        name.setMaxLines(ItemPage.TITLE_LINES);
        name.setEllipsize(TextUtils.TruncateAt.END);
        name.setPadding(0, 0, 0, dp(ItemPage.GAP_IN_GROUP_DP));
        name.setAccessibilityHeading(true);
        words.addView(name);
        framePart("title", name);
        bigTitle(name);
        // The episode line keeps its 48 dp row from the first frame, so home's answer moves nothing.
        if (episode) words.addView(episodeLine(series), new LinearLayout.LayoutParams(-1, -2));
        String year = about == null ? "" : about.optString("year", "");
        String rating = about == null ? "" : about.optString("contentRating", "");
        String watchedOn = about != null && !about.optString("watchedAt", "").isEmpty() ? about.optString("watchedAt") : rowWatchedAt;
        String facts = ItemPage.facts(duration, resume, watched, watchedOn, today(), year, rating);
        TextView factsLine = sp(t.text(this, facts.isEmpty() ? " " : facts, Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
        factsLine.setMaxLines(1);
        factsLine.setEllipsize(TextUtils.TruncateAt.END);
        words.addView(factsLine);
        framePart("facts", factsLine);

        String own = about == null ? "" : about.optString("art", "");
        // A film's picture is a poster until it says otherwise; an episode's a still.
        boolean beside = hero(!own.isEmpty() && art.isEmpty() ? own : art, "movie".equals(kind), ItemPage.progress(resume, duration, watched), words);

        String target = inPlayerTarget();
        inPlayerShown = target;
        ItemPage.Button spec = ItemPage.primary(!target.isEmpty(), watched, resume, duration, leafRate, title);
        int glyph = spec.does == ItemPage.Primary.OPEN_PLAYER ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_open
                : spec.does == ItemPage.Primary.PLAY_AGAIN ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay : R.drawable.dayside_np_play;
        boolean chip = spec.does != ItemPage.Primary.OPEN_PLAYER && leafSet.has(MediaKind.Action.PLAY_ON);
        headerBox.addView(actionRow(glyph, spec, chip, false, (to, shuffle) -> primaryAction(spec.does, target, to)));

        // Beside a poster the description is in the poster's column (hero); else under the button.
        summaryBelow = !beside;
        View summary = beside ? null : itemSummary();
        if (summary != null) headerBox.addView(summary);

        if (episode) {
            String season = seasonOf();
            if (!season.isEmpty() && !season.equals(courseFor)) loadCourse(season);
            View list = courseList(series, season);
            if (list != null) headerBox.addView(list);
        }
        askRate(contentIdOf(parent));
    }

    /** Today as the household's history writes a date ("2026-12-11"): a watched date this year leaves its year out. */
    private static String today() { return java.time.LocalDate.now().toString(); }

    /**
     * The page's picture and its words. A landscape picture (a still, a backdrop) runs edge to edge straight
     * under the bar at its own shape, scaled to fill, no corners, the resume place ({@code done}, 0 to 1)
     * along its foot, the words under it. A poster sits at the start, {@link ItemPage#POSTER_W_DP} wide at its
     * own shape, the words beside it. A frame baked into a still (FrameTrim) is cut away before either.
     */
    /** Whether the description is drawn under the button (false: beside the poster, in its column). */
    private boolean summaryBelow = true;

    /** @return whether the picture is a poster, with the description beside it (the caller leaves it out below). */
    /** seasonHeader's hero: the 2:3 poster box whatever the art's shape (no backdrop, no resize). */
    private boolean heroFixed;

    /** The hero poster's count badge ("4 seasons" on a show's poster); null without a poster. */
    private TextView heroBadge;

    /** A show's season count on its poster, once home or the loaded rows know it. */
    private void seasonBadge() {
        if (heroBadge == null) return;
        int n = video() && "show".equals(kind) ? VideoHeader.seasons(about, childRows()) : 0;
        heroBadge.setText(n > 0 ? ItemPage.seasonCountWords(n) : "");
        heroBadge.setVisibility(n > 0 ? View.VISIBLE : View.GONE);
    }

    private boolean hero(String url, boolean posterFirst, float done, LinearLayout words) {
        final int m = WindowClass.of(this).marginDp();
        final int bleed = dp(ItemPage.bleedDp(m));
        final int fullDp = Math.min(getResources().getConfiguration().screenWidthDp, WindowClass.READABLE_MAX_DP + 2 * m);
        Bitmap hit = url.isEmpty() ? null : TRIMMED.get(url);
        boolean poster = heroFixed || (hit != null ? ItemPage.poster(hit.getWidth(), hit.getHeight()) : posterFirst);
        LinearLayout.LayoutParams wordsLp = new LinearLayout.LayoutParams(-1, -2);
        if (poster) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.TOP);
            row.setPadding(0, dp(ItemPage.TOP_GAP_DP), 0, 0);
            ImageView img = new ImageView(this);
            img.setScaleType(ImageView.ScaleType.CENTER_CROP);
            img.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            // No art yet: a flat tile at 4 % ink in the poster's place (no blank space for it to pop into).
            img.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x0A));
            framePart("poster", img);
            int w = ItemPage.POSTER_W_DP;
            int h = hit != null && !heroFixed ? Math.round(w * hit.getHeight() / (float) hit.getWidth()) : w * 3 / 2;
            final boolean fixedBox = heroFixed;
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(w), dp(h));
            // The poster holds a show's season count (seasonBadge), as a season row's still holds its episodes.
            android.widget.FrameLayout box = new android.widget.FrameLayout(this);
            box.addView(img, new android.widget.FrameLayout.LayoutParams(-1, -1));
            heroBadge = badge("");
            heroBadge.setVisibility(View.GONE);
            box.addView(heroBadge, badgeAt(Gravity.BOTTOM | Gravity.START));
            row.addView(box, lp);
            loadTrimmed(img, url, ART_PX, b -> {
                if (fixedBox) return;   // the 2:3 box holds (centre-cropped): nothing moves when the art lands
                lp.height = dp(Math.round(w * b.getHeight() / (float) b.getWidth()));
                box.setLayoutParams(lp);
            });
            seasonBadge();
            // The words' column is the poster's height: the description fills what the title and facts leave.
            wordsLp = new LinearLayout.LayoutParams(0, -1, 1);
            wordsLp.setMarginStart(dp(ItemPage.GAP_BETWEEN_GROUPS_DP));
            row.addView(words, wordsLp);
            headerBox.addView(row);
            besideSummary(words);
            return true;
        }
        int[] size = ItemPage.artSize(fullDp, hit == null ? 0 : hit.getWidth(), hit == null ? 0 : hit.getHeight());
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x0A));
        framePart("poster", frame);
        frame.addView(img, new android.widget.FrameLayout.LayoutParams(-1, -1));
        View fill = null;
        if (done > 0) {
            View track = new View(this);
            track.setBackgroundColor(DaysideTheme.withAlpha(0xffffffff, 0x4d));
            frame.addView(track, new android.widget.FrameLayout.LayoutParams(-1, dp(ItemPage.PROGRESS_DP), Gravity.BOTTOM));
            fill = new View(this);
            fill.setBackgroundColor(t.primary);
            frame.addView(fill, new android.widget.FrameLayout.LayoutParams(Math.round(dp(size[0]) * done), dp(ItemPage.PROGRESS_DP), Gravity.BOTTOM | Gravity.START));
        }
        // Edge to edge: out through the page's side margin; a picture narrower than the page (a capped poster) is centred.
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(size[0]), dp(size[1]));
        lp.setMarginStart(-bleed);
        lp.setMarginEnd(-bleed);
        lp.gravity = Gravity.CENTER_HORIZONTAL;
        headerBox.addView(frame, lp);
        final View progressFill = fill;
        loadTrimmed(img, url, ART_PX, b -> {
            // The picture's own shape, once known: never letterboxed.
            int[] real = ItemPage.artSize(fullDp, b.getWidth(), b.getHeight());
            if (dp(real[0]) == lp.width && dp(real[1]) == lp.height) return;
            lp.width = dp(real[0]);
            lp.height = dp(real[1]);
            frame.setLayoutParams(lp);
            if (progressFill != null) progressFill.getLayoutParams().width = Math.round(lp.width * done);
        });
        wordsLp.topMargin = dp(ItemPage.GAP_BETWEEN_GROUPS_DP);
        headerBox.addView(words, wordsLp);
        return false;
    }

    /**
     * The description beside a poster: 15 sp secondary under the facts, clamped to the lines that fit down
     * to the poster's foot (ItemPage.besideLines) and ending in an inline "… More"; open, the rest flows
     * full width under the poster, ending in Less. The words' column and the rest are its targets.
     */
    private void besideSummary(LinearLayout words) {
        final String summary = pageSummary();
        if (summary.isEmpty()) return;
        int secondary = dev.daysidestation.dayside.shellkit.ThemeColors.mix(t.inkMuted, t.ink, 0.5);
        TextView text = sp(t.text(this, summary, Type.BODY, secondary, false), ItemPage.SECONDARY_SP);
        framePart("description", text);
        text.setEllipsize(null);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, 0, 1);
        lp.topMargin = dp(ItemPage.BESIDE_GAP_DP);
        words.addView(text, lp);
        TextView rest = sp(t.text(this, "", Type.BODY, secondary, false), ItemPage.SECONDARY_SP);
        rest.setVisibility(View.GONE);
        // The words under the poster go on one line's spacing after the last line beside it (the
        // lines beside it are spread to end at the poster's foot), so the paragraph reads as one.
        rest.setPadding(0, 0, 0, 0);
        headerBox.addView(rest, new LinearLayout.LayoutParams(-1, -2));
        final boolean[] open = { false };
        final int[] shown = { -1, -1, 0 };   // lines, width, the cut
        final CharSequence[] shut = { summary };
        Runnable draw = () -> {
            if (open[0]) {
                text.setText(summary.substring(0, shown[2]));
                rest.setText(withLink(DetailLook.rest(summary, shown[2]) + " ", "Less"));
                rest.setVisibility(View.VISIBLE);
            } else {
                text.setText(shut[0]);
                rest.setVisibility(View.GONE);
            }
        };
        View.OnClickListener toggle = v -> {
            open[0] = !open[0];
            action(open[0] ? "summary_more" : "summary_less");
            draw.run();
        };
        final float baseExtra = text.getLineSpacingExtra();
        final int baseLine = text.getPaint().getFontMetricsInt(null) + Math.round(baseExtra);
        text.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> {
            int width = text.getWidth();
            int lines = ItemPage.besideLines(text.getHeight(), 0, baseLine);
            if (width <= 0 || (lines == shown[0] && width == shown[1])) return;
            shown[0] = lines;
            shown[1] = width;
            android.text.StaticLayout full = android.text.StaticLayout.Builder.obtain(summary, 0, summary.length(), text.getPaint(), width)
                    .setLineSpacing(baseExtra, text.getLineSpacingMultiplier()).setIncludePad(text.getIncludeFontPadding()).build();
            boolean cut = full.getLineCount() > lines;
            shown[2] = !cut ? summary.length() : lines <= 0 ? 0 : full.getLineEnd(lines - 1);
            String collapsed = cut ? ItemPage.collapsed(summary, shown[2]) : summary;
            shut[0] = cut ? withLink(collapsed.substring(0, collapsed.length() - "More".length()), "More") : summary;
            // The column's spare height (under one line) shared between the lines beside the poster.
            final float spread = ItemPage.besideSpread(text.getHeight(), lines, baseLine);
            v.post(() -> {
                text.setLineSpacing(baseExtra + (cut ? spread : 0f), text.getLineSpacingMultiplier());
                text.setMaxLines(Math.max(1, lines));
                text.setVisibility(lines <= 0 ? View.INVISIBLE : View.VISIBLE);
                if (cut) {
                    words.setOnClickListener(toggle);
                    words.setBackground(t.pressable(null));
                    rest.setOnClickListener(toggle);
                    words.setContentDescription(title + ". " + summary);
                    UiTelemetry.tag(words, "browse.summary_more");
                }
                draw.run();
            });
        });
    }

    /** Pictures with any baked-in frame cut away (FrameTrim), by URL: a redraw of the page uses the same one at once. */
    static final android.util.LruCache<String, Bitmap> TRIMMED = new android.util.LruCache<String, Bitmap>(24 * 1024 * 1024) {
        @Override protected int sizeOf(String key, Bitmap value) { return Math.max(1, value.getAllocationByteCount()); }
    };

    /**
     * {@code url}'s picture into {@code into} (scaled to fill: CENTER_CROP), with a frame baked into it cut
     * away (FrameTrim); {@code shaped} hears the picture as drawn, to size its box to the picture's own shape.
     * The page's colour comes from the hero's picture.
     */
    private void loadTrimmed(ImageView into, String url, int px, java.util.function.Consumer<Bitmap> shaped) {
        loadTrimmed(into, url, px, shaped, null);
    }

    /** As above; {@code missing} runs when there is no picture to draw (no URL, or it could not be fetched). */
    private void loadTrimmed(ImageView into, String url, int px, java.util.function.Consumer<Bitmap> shaped, Runnable missing) {
        into.setTag(url);
        if ((url == null || url.isEmpty()) && missing != null) { into.setImageDrawable(null); missing.run(); return; }
        boolean heroPicture = px == ART_PX;
        if (url == null || url.isEmpty()) { into.setImageDrawable(null); if (heroPicture) applyAccent(dev.daysidestation.dayside.shellkit.CoverColor.NONE, ""); return; }
        Bitmap hit = TRIMMED.get(url);
        if (hit != null) {
            into.setImageBitmap(hit);
            if (shaped != null) shaped.accept(hit);
            if (heroPicture) applyAccent(url.equals(accentUrl) ? coverAccent : accentOf(hit), url);
            return;
        }
        covers.execute(() -> {
            Bitmap raw = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, px);
            Bitmap b = raw == null ? null : trimmed(raw);
            if (b != null) TRIMMED.put(url, b);
            int a = b == null || !heroPicture ? dev.daysidestation.dayside.shellkit.CoverColor.NONE : accentOf(b);
            main.post(() -> {
                if (isDestroyed() || !url.equals(into.getTag())) return;
                if (b != null) {
                    into.setImageBitmap(b);
                    if (shaped != null) shaped.accept(b);
                } else if (missing != null) missing.run();
                if (heroPicture) applyAccent(a, url);
            });
        });
    }

    /**
     * An episode's still into its row (phone 390). A still fills its slot; a poster served in its place is
     * fitted whole on black (EpisodeRow.show); none at all (no URL, or the fetch failed) takes the page's own
     * cover, fitted the same way, so a row is never an empty box. Each case is counted for browse.row-art.
     */
    private void loadStill(ImageView thumb, String url) {
        loadTrimmed(thumb, url, 288, b -> {
            // loadTrimmed drew it CENTER_CROP: redrawn by the slot's rule, and counted when fitted.
            if (EpisodeRow.show(thumb, b)) countRowArt("portrait", url);
        }, () -> {
            countRowArt("missing", url.isEmpty() ? "row@" + System.identityHashCode(thumb) : url);
            String page = accentUrl;
            if (page != null && !page.isEmpty() && !page.equals(url)) loadTrimmed(thumb, page, 288, b -> EpisodeRow.show(thumb, b), null);
        });
    }

    /** This page's rows whose still was a poster or missing, by kind: logged once, after the rows have loaded. */
    private final RowArt rowArt = new RowArt();
    private boolean rowArtPosted;

    private void countRowArt(String kind, String row) {
        rowArt.add(kind, row);
        if (rowArtPosted) return;
        rowArtPosted = true;
        main.postDelayed(() -> {
            for (java.util.Map.Entry<String, Integer> e : rowArt.counts().entrySet()) {
                Log.i(TAG, "browse.row-art kind=" + e.getKey() + " count=" + e.getValue());
                try { UiTelemetry.event("Browse", "browse.row-art", new JSONObject().put("kind", e.getKey()).put("count", e.getValue())); }
                catch (org.json.JSONException ignored) { }
            }
        }, 2000);
    }

    /** {@code b} with a frame baked into it cut away (FrameTrim, read on a 160 × 90 copy), else {@code b}. */
    static Bitmap trimmed(Bitmap b) {
        final int w = 160, h = 90;
        Bitmap small = Bitmap.createScaledBitmap(b, w, h, true);
        int[] px = new int[w * h];
        small.getPixels(px, 0, w, 0, 0, w, h);
        int[] box = FrameTrim.inner(px, w, h);
        if (box == null) return b;
        int[] r = FrameTrim.scale(box, w, h, b.getWidth(), b.getHeight());
        return Bitmap.createBitmap(b, r[0], r[1], r[2], r[3]);
    }

    /** The artwork's longest side to ask for: a phone's full width at 3×. */
    private static final int ART_PX = 1080;

    /** "Episode 12 of 31 · How to Talk to Kids ›": a 48 dp row; the season opens the season's page. */
    private View episodeLine(SeriesLine series) {
        String[] parts = ItemPage.episodeLine(series);
        String seasonId = seasonOf();
        boolean link = !seasonId.isEmpty() && !parts[1].isEmpty();
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(parts[0]);
        if (!parts[1].isEmpty()) {
            b.append(" · ");
            int at = b.length();
            b.append(parts[1]);
            if (link) b.append(" ›");
            b.setSpan(new android.text.style.ForegroundColorSpan(t.ink), at, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        TextView line = sp(t.text(this, b.length() == 0 ? " " : b, Type.BODY, t.inkMuted, false), ItemPage.SECONDARY_SP);
        line.setMaxLines(2);
        line.setEllipsize(TextUtils.TruncateAt.END);
        line.setMinHeight(dp(ItemPage.TARGET_DP));
        line.setGravity(Gravity.CENTER_VERTICAL);
        if (link) {
            line.setBackground(t.pressable(null));
            line.setContentDescription(parts[0] + ". Open " + parts[1]);
            UiTelemetry.tag(line, "browse.item_season");
            final String seasonTitle = about == null ? parts[1] : about.optString("seasonTitle", parts[1]);
            line.setOnClickListener(v -> openSeason(seasonId, seasonTitle));
        }
        return line;
    }

    private void openSeason(String seasonId, String seasonTitle) {
        action("go_to_season");
        String course = courseWords;
        open(this, "level", ShowContext.page(seasonId), "season", seasonTitle, course, "");
    }


    /**
     * The one primary, full width and 52 dp tall, saying exactly what it plays ({@code label}, the speed
     * under it when not 1×), and beside it Play on…, a 52 dp outlined square.
     */
    /**
     * A book's or a text collection's page opened from a Continue card: the split button, armed. WHAT is the
     * resume point ("Resume 70 · 1 min left"), WHERE the device it was left on (pickedHere), so one more tap
     * continues it there; the chip changes it first.
     */
    private View armedRow() {
        ItemPage.Words w = PlayButton.armedWords(armHead, armTime);
        return actionRow(R.drawable.dayside_np_play, w, true, false, (to, shuffle) -> {
            action("continue_armed");
            // Here: the list from the resume point on (PlayButton.armedPlayId), not the part alone.
            if (to == null || to.phone() || !onTarget.isEmpty()) play(PlayButton.armedPlayId(armId, armParent), false, title, subtitle, art, null, -1, true, armTextKind);
            else playTo(to, armId, title, subtitle, art, -1, false);
        });
    }

    /** What the split button plays when its action is tapped: on {@code to}, shuffled or not. */
    interface Starter { void start(PlayButton.Target to, boolean shuffle); }

    /**
     * The split play button (PlayButton): one 52 dp pill that says WHAT, HOW and WHERE before it is pressed.
     * The left part: ▶ (⤮ when shuffled) and the headline of what plays next ({@code w}; "Shuffle <title>"
     * when shuffle is on), then in 13 sp at 75 % the time and the indicators of what is not the default
     * ("5 min left · 2× · Audio"). A tap plays exactly that ({@code run}, after the HOW choices reached home);
     * a hold, or TalkBack's "Playback options", opens HOW (playHow). With {@code chip}, the target chip on
     * the right behind a 1 dp divider (20 % ink) on a darker fill of the accent: the device's icon, its
     * short name, ▾; its tap opens WHERE (the device picker). One line always (PlayButton.fit, measured as
     * drawn). Under it a 13 sp notice when a screen was passed over, or the first-time hint.
     */
    private View actionRow(int glyphRes, ItemPage.Words w, boolean chip, boolean canShuffle, Starter run) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(0, dp(ItemPage.GAP_BETWEEN_GROUPS_DP), 0, 0);
        int fill = DetailLook.videoPlayFill(t.primary, t.background);
        int ink = DetailLook.playGlyph(fill);
        LinearLayout pill = new LinearLayout(this);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(DaysideTheme.round(fill, dp(ItemPage.PRIMARY_DP / 2)));
        pill.setClipToOutline(true);
        pill.setTag("item.primary");

        LinearLayout left = new LinearLayout(this);
        left.setGravity(Gravity.CENTER_VERTICAL);
        left.setBackground(t.pressable(null));
        left.setPaddingRelative(dp(PlayButton.PAD_DP), 0, dp(PlayButton.END_PAD_DP), 0);
        ImageView glyph = new ImageView(this);
        glyph.setImageTintList(ColorStateList.valueOf(ink));
        glyph.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        left.addView(glyph, new LinearLayout.LayoutParams(dp(PlayButton.GLYPH_DP), dp(PlayButton.GLYPH_DP)));
        TextView head = sp(t.text(this, w.head, Type.BODY, ink, true), ItemPage.SECONDARY_SP);
        head.setSingleLine(true);
        head.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        LinearLayout.LayoutParams headLp = new LinearLayout.LayoutParams(0, -2, 1);
        headLp.setMarginStart(dp(PlayButton.GLYPH_GAP_DP));
        left.addView(head, headLp);
        TextView detail = sp(t.text(this, "", Type.LABEL, DaysideTheme.withAlpha(ink, 0xBF), false), ItemPage.META_SP);
        detail.setSingleLine(true);
        LinearLayout.LayoutParams detailLp = new LinearLayout.LayoutParams(-2, -2);
        detailLp.setMarginStart(dp(PlayButton.DETAIL_GAP_DP));
        left.addView(detail, detailLp);
        pill.addView(left, new LinearLayout.LayoutParams(0, -1, 1));
        // ⋮: HOW, in the action's own fill, 48 dp, always there (the hold on the action is its shortcut).
        View moreRule = new View(this);
        moreRule.setBackgroundColor(DaysideTheme.withAlpha(ink, 0x33));
        pill.addView(moreRule, new LinearLayout.LayoutParams(dp(PlayButton.DIVIDER_DP), -1));
        ImageView more = new ImageView(this);
        more.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_more);
        more.setImageTintList(ColorStateList.valueOf(ink));
        more.setScaleType(ImageView.ScaleType.CENTER);
        more.setBackground(t.pressable(null));
        UiTelemetry.tag(more, "browse.play_how");
        pill.addView(more, new LinearLayout.LayoutParams(dp(PlayButton.MORE_DP), -1));

        TextView name = null;
        ImageView icon = null;
        LinearLayout right = null;
        if (chip) {
            View divider = new View(this);
            divider.setBackgroundColor(DaysideTheme.withAlpha(ink, 0x33));
            pill.addView(divider, new LinearLayout.LayoutParams(dp(PlayButton.DIVIDER_DP), -1));
            // The one device chip (WhereChip): Now playing's view switcher and its WHERE are the same component.
            WhereChip where = WhereChip.build(this, t, ink, new android.graphics.drawable.ColorDrawable(
                    dev.daysidestation.dayside.shellkit.ThemeColors.mix(fill, 0xff000000, 0.14)), "browse.play_target");
            right = where.root;
            icon = where.icon;
            name = where.name;
            pill.addView(right, new LinearLayout.LayoutParams(-2, -1));
        }
        box.addView(pill, new LinearLayout.LayoutParams(-1, dp(ItemPage.PRIMARY_DP)));
        TextView notice = sp(t.text(this, "", Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
        notice.setVisibility(View.GONE);
        notice.setPadding(0, dp(ItemPage.GAP_IN_GROUP_DP), 0, 0);
        box.addView(notice, new LinearLayout.LayoutParams(-1, -2));

        Split split = new Split(w, glyphRes, chip, canShuffle, pill, glyph, head, detail, icon, name, right, left, notice);
        framePart("button", pill);
        split.more = more;
        more.setOnClickListener(v -> touched(split, PlayButton.Part.MORE, false, run));
        shownSplit = split;
        pill.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> { if (r - l != or - ol) v.post(split::bind); });
        left.setOnClickListener(v -> touched(split, PlayButton.Part.ACTION, false, run));
        left.setOnLongClickListener(v -> { touched(split, PlayButton.Part.ACTION, true, run); return true; });
        // TalkBack: HOW is an action of its own, never long-press only.
        left.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(R.id.dayside_browse_play_options, "Playback options"));
            }

            @Override public boolean performAccessibilityAction(View host, int action, android.os.Bundle args) {
                if (action == R.id.dayside_browse_play_options) { touched(split, PlayButton.Part.ACTION, true, run); return true; }
                return super.performAccessibilityAction(host, action, args);
            }
        });
        UiTelemetry.tag(left, "browse.primary");
        if (right != null) right.setOnClickListener(v -> touched(split, PlayButton.Part.CHIP, false, run));
        split.bind();
        // What a remembered or controlled screen is doing now: a fresh answer may turn the chip back to this phone.
        if (chip) recheck(split);
        return box;
    }

    /** A touch on the split button, as PlayButton.touch routes it: the action plays, its hold is HOW, the chip WHERE. */
    private void touched(Split split, PlayButton.Part part, boolean hold, Starter run) {
        switch (PlayButton.touch(part, hold)) {
            case HOW: playHow(split); return;
            case WHERE: pickTarget(split); return;
            default:
                PlayButton.Target to = split.chip ? targetNow() : phoneTarget();
                PlaySettings ps = settings();
                java.util.function.Consumer<PlayButton.Target> go = target -> ps.play((r, q, sh) -> main.post(() -> {
                    if (!isDestroyed()) run.start(target, sh && split.canShuffle);
                }));
                if (split.chip) checkThenPlay(to, split, go);
                else go.accept(to);
        }
    }

    /** The split button on the page now (one: the season's or the item's), re-bound when its target changes. */
    private Split shownSplit;
    /** The mini player's target when the split button was last bound to it. */
    private String splitControl = "";

    /** A target picked on this page's chip (null: none yet), ahead of the controlled screen and the remembered pick. */
    private PlayButton.Candidate pickedHere;

    private static final String PREF_TARGET = "play.target.id", PREF_TARGET_NAME = "play.target.name",
            PREF_TARGET_SHORT = "play.target.short", PREF_TARGET_PREP = "play.target.prep";

    /** Whether the measured widths were logged once on this page (browse.play-fit). */
    private boolean fitLogged;

    private final class Split {
        final ItemPage.Words w;
        final int glyphRes;
        final boolean chip, canShuffle;
        final LinearLayout pill, left, right;
        final TextView head, detail, name, notice;
        final ImageView glyph, icon;
        ImageView more;
        String tapNotice = "";

        Split(ItemPage.Words w, int glyphRes, boolean chip, boolean canShuffle, LinearLayout pill, ImageView glyph, TextView head, TextView detail,
              ImageView icon, TextView name, LinearLayout right, LinearLayout left, TextView notice) {
            this.w = w; this.glyphRes = glyphRes; this.chip = chip; this.canShuffle = canShuffle; this.pill = pill; this.glyph = glyph;
            this.head = head; this.detail = detail; this.icon = icon; this.name = name; this.right = right; this.left = left; this.notice = notice;
        }

        /** WHAT, HOW and WHERE as they stand, what fits, and what TalkBack reads. */
        void bind() {
            if (isDestroyed()) return;
            PlaySettings ps = settings();
            boolean shuffled = canShuffle && ps.shuffle();
            ItemPage.Words shown = shuffled ? ItemPage.shuffle(title) : w;
            glyph.setImageResource(shuffled ? R.drawable.dayside_np_shuffle : glyphRes);
            String indicators = PlayButton.indicators(ps.rate(), ps.quality());
            PlayButton.Target to = chip ? targetNow() : null;
            float d = getResources().getDisplayMetrics().density;
            String[] names = to == null ? null : PlayButton.chipNames(to);
            int width = pill.getWidth();
            PlayButton.Fit fit = width <= 0
                    ? new PlayButton.Fit(shown.headLong, PlayButton.detail(shown.time, indicators), names == null ? null : names[0])
                    : PlayButton.fit(shown, indicators, names, width, d, new PlayButton.Measure() {
                        @Override public float head(String s) { return head.getPaint().measureText(s); }
                        @Override public float detail(String s) { return detail.getPaint().measureText(s); }
                        @Override public float chip(String s) { return name == null ? 0 : name.getPaint().measureText(s); }
                    });
            if (width > 0 && !fitLogged) {
                fitLogged = true;
                Log.i(TAG, "browse.play-fit pill=" + Math.round(width / d) + "dp head=" + Math.round(head.getPaint().measureText(shown.headLong) / d)
                        + "dp detail=" + Math.round(detail.getPaint().measureText(PlayButton.detail(shown.time, indicators)) / d)
                        + "dp chip=" + (name == null || names == null ? 0 : Math.round(name.getPaint().measureText(names[0]) / d))
                        + "dp density=" + d + " -> head=\"" + fit.head + "\" detail=\"" + fit.detail + "\" chip=\"" + fit.chip + "\"");
            }
            head.setText(fit.head);
            detail.setText(fit.detail);
            detail.setVisibility(fit.detail.isEmpty() ? View.GONE : View.VISIBLE);
            left.setContentDescription(PlayButton.actionSpoken(shown, to, ps.rate(), ps.quality()));
            if (more != null) more.setContentDescription(PlayButton.howSpoken(ps.rate(), ps.quality(), canShuffle && ps.shuffle()));
            if (to != null) {
                name.setText(fit.chip == null ? "" : fit.chip);
                name.setVisibility(fit.chip == null || fit.chip.isEmpty() ? View.GONE : View.VISIBLE);
                icon.setImageResource(dev.daysidestation.dayside.shellkit.DeviceTile.icon(to.phone() ? "phone" : "tv", ""));
                right.setContentDescription(PlayButton.chipSpoken(to));
            }
            String say = !tapNotice.isEmpty() ? tapNotice : to != null ? to.notice : "";
            notice.setText(say);
            notice.setVisibility(say.isEmpty() ? View.GONE : View.VISIBLE);
        }
    }

    /** This page's HOW: the course's speed and quality (home's answer, askRate) and this collection's shuffle (prefs). */
    private PlaySettings playSettings;
    private String playSettingsFor = "";
    private final java.util.concurrent.ExecutorService settingsWork = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread th = new Thread(r, "Dayside-play-settings");
        th.setDaemon(true);
        return th;
    });

    /** The settings item: the page's first episode (a season) or the item itself, as askRate asks home. */
    private String settingsCid() {
        if (videoLeafPage()) return contentIdOf(parent);
        for (JSONObject r : episodeRows()) return contentIdOf(r.optString("id"));
        return contentIdOf(parent);
    }

    private PlaySettings settings() {
        String cid = settingsCid();
        String collection = contentIdOf(parent);
        if (playSettings != null && cid.equals(playSettingsFor)) return playSettings;
        final ContextSpeed.Item item = new ContextSpeed.Item(cid, "", "", true, true);
        final android.content.Context app = getApplicationContext();
        final SharedPreferences speeds = getSharedPreferences(LongFormPolicy.PREFS, MODE_PRIVATE);
        final SharedPreferences mine = prefs();
        PlaySettings ps = new PlaySettings(leafRate > 0 ? leafRate : 1f, leafQuality == null ? ContextQuality.AUTO : leafQuality.quality,
                new PlaySettings.Client() {
                    @Override public ContextSpeed.Saved speed(String scope, float rate) {
                        return ContextSpeed.record(item, rate, new PayloadSettings(media), SettingsCache.get(app), new PrefsSpeedMemory(speeds));
                    }

                    @Override public ContextSpeed.Saved quality(String scope, String quality) {
                        return new PayloadSettings(media).quality().choose(item, scope, quality);
                    }

                    @Override public void shuffle(boolean on) { mine.edit().putBoolean(PREF_SHUFFLE + collection, on).apply(); }
                }, settingsWork);
        ps.remembered(prefs().getBoolean(PREF_SHUFFLE + collection, false));
        playSettings = ps;
        playSettingsFor = cid;
        return ps;
    }

    private static final String PREF_SHUFFLE = "play.shuffle.";

    /**
     * HOW: one sheet, "Playback options": Shuffle (not for a course), Speed (SpeedControl, the one speed control)
     * and Quality (QualityControl, the one quality control: Auto, the item's rungs, Audio only from home's answer;
     * Auto / 720p / 480p / Audio only when the item announced none before playback). A change shows on the
     * button at once and plays nothing (PlaySettings).
     */
    /**
     * The playback options sheet (phone 370; one control a setting, phone 387; HowSheet's rules): Speed over its
     * scale, Quality over its scale and state line, then Shuffle and Audio only as chips on one line. 8 dp between
     * sections, 16 dp side margins: the whole sheet shows without scrolling.
     */
    private void playHow(Split split) {
        action("play_how");
        PlaySettings ps = settings();
        dev.daysidestation.dayside.shellkit.BottomSheet sheet = new dev.daysidestation.dayside.shellkit.BottomSheet(this);
        LinearLayout col = sheet.body();
        List<View> sections = new ArrayList<>();
        // Phone 387: one label per setting, its control full width under it, edges on one 16 dp line; the on/off
        // options as chips on one line; 8 dp between sections.
        int side = dp(16), slider = side - dp(dev.daysidestation.dayside.shellkit.NotchSlider.INSET_DP);
        TextView heading = t.text(this, "Playback options", Type.TITLE, t.ink, true);
        heading.setAccessibilityHeading(true);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.setPaddingRelative(side, 0, side, 0);
        col.addView(heading, new LinearLayout.LayoutParams(-1, dp(HowSheet.TITLE_DP)));
        sections.add(heading);

        SpeedControl speed = new SpeedControl(this, t, ps.rate(), r -> { ps.speed(r); split.bind(); });
        sections.add(howSection(col, labelled("Speed", speed.view, slider), -2));

        List<String> offered = leafQuality != null && leafQuality.choosable() ? leafQuality.options : java.util.Arrays.asList(PlaySettings.LADDER);
        QualityControl quality = new QualityControl(this, t, offered, ps.quality(), leafQuality == null ? "" : leafQuality.best,
                stored -> { ps.quality(stored); split.bind(); });
        if (quality.box != null) sections.add(howSection(col, labelled("Quality", quality.box, slider), -2));

        // Shuffle (a shuffleable collection) or the order's note, and Audio only: chips on one line.
        HowSheet.Order order = HowSheet.order(split.canShuffle, pageWords());
        LinearLayout chips = new LinearLayout(this);
        chips.setGravity(Gravity.CENTER_VERTICAL);
        chips.setPaddingRelative(side, 0, side, 0);
        if (order.toggle) {
            OptionChip shuffle = new OptionChip(this, t, "Shuffle", ps.shuffle(), on -> { ps.shuffle(on); split.bind(); });
            UiTelemetry.tag(shuffle, "play_how.shuffle");
            chips.addView(shuffle, new LinearLayout.LayoutParams(-2, -2));
        } else {
            TextView note = sp(t.text(this, order.reason, Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
            note.setContentDescription(order.label + ", " + order.value + ". " + order.reason);
            chips.addView(note, new LinearLayout.LayoutParams(0, -2, 1f));
        }
        if (quality.audioChip != null) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.setMarginStart(dp(8));
            chips.addView(quality.audioChip, lp);
        }
        sections.add(howSection(col, chips, dp(HowSheet.CHIPS_DP)));
        sheet.show();
        col.post(() -> logSheetFrame(sections));
    }

    /** sheet.frame: each section's top and height (dp), to check the sheet against HowSheet's sizes. */
    private void logSheetFrame(List<View> sections) {
        try {
            float d = getResources().getDisplayMetrics().density;
            JSONArray out = new JSONArray();
            for (View v : sections) out.put(new JSONObject().put("top", Math.round(v.getTop() / d)).put("height", Math.round(v.getHeight() / d)));
            UiTelemetry.event("Browse", "sheet.frame", new JSONObject().put("sheet", "play_how").put("sections", out)
                    .put("screen", Math.round(getResources().getDisplayMetrics().heightPixels / d)));
        } catch (org.json.JSONException ignored) { }
    }

    /** A setting's label over its control: the label on the 16 dp edge, the control's track lined up with it. */
    private LinearLayout labelled(String label, View control, int controlSide) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        TextView l = sp(t.text(this, label, Type.BODY, t.ink, false), ItemPage.SECONDARY_SP);
        l.setSingleLine(true);
        l.setPaddingRelative(dp(16), 0, dp(16), 0);
        box.addView(l, new LinearLayout.LayoutParams(-1, dp(HowSheet.LABEL_DP)));
        control.setPaddingRelative(controlSide, 0, controlSide, 0);
        box.addView(control, new LinearLayout.LayoutParams(-1, -2));
        return box;
    }

    /** Adds a section {@code height} tall (-2: its own), {@link HowSheet#GAP_DP} under the one before. */
    private View howSection(LinearLayout col, View section, int height) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, height);
        lp.topMargin = dp(HowSheet.GAP_DP);
        col.addView(section, lp);
        return section;
    }

    /** What this page is called (the lexicon): a season by its title (a named one is a course), else by its kind and id. */
    private dev.daysidestation.dayside.shellkit.Lexicon.Words pageWords() {
        if ("season".equals(kind)) return dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.season(onlySeason ? seasonOwnTitle : title));
        return dev.daysidestation.dayside.shellkit.Lexicon.of(kind, armTextKind, contentIdOf(parent));
    }

    private PlayButton.Target phoneTarget() { return PlayButton.resolve(null, null, null, null); }

    /**
     * Where the button plays now (PlayButton.resolve): a scoped Browse's screen; the chip's pick on this
     * page; the screen the phone controls (the mini player's remote session, NowPlayingNote); the last
     * pick on a chip (this page's prefs); else this phone. Off is what the screen last answered (ScreenMemory).
     */
    private PlayButton.Target targetNow() {
        // Each screen's short name (devices.yml short_name) as the phone home's last screens list gave it.
        List<TargetPicker.Target> known = cachedTargets();
        PlayButton.Candidate scoped = new PlayButton.Candidate(onTarget, onTargetName, TargetPicker.shortNameOf(known, onTarget),
                TargetPicker.prepositionOf(known, onTarget), PlayButton.Reach.UNKNOWN);
        dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry e = dev.daysidestation.dayside.shellkit.NowPlayingNote.current();
        PlayButton.Candidate controlling = e == null || NowPlayingActivity.LOCAL.equals(e.target) ? null
                : new PlayButton.Candidate(e.target, e.targetName, TargetPicker.shortNameOf(known, e.target),
                        TargetPicker.prepositionOf(known, e.target), reachOf(e.target));
        String id = prefs().getString(PREF_TARGET, "");
        // The list's short name when it lists the screen (the config may have changed since), else the one kept with the pick.
        PlayButton.Candidate remembered = id.isEmpty() ? null
                : new PlayButton.Candidate(id, prefs().getString(PREF_TARGET_NAME, id),
                        TargetPicker.lists(known, id) ? TargetPicker.shortNameOf(known, id) : prefs().getString(PREF_TARGET_SHORT, ""),
                        TargetPicker.lists(known, id) ? TargetPicker.prepositionOf(known, id) : prefs().getString(PREF_TARGET_PREP, ""),
                        PlayButton.PHONE.equals(id) ? PlayButton.Reach.ON : reachOf(id));
        PlayButton.Candidate picked = pickedHere == null ? null
                : new PlayButton.Candidate(pickedHere.id, pickedHere.name, pickedHere.shortName, pickedHere.preposition, PlayButton.PHONE.equals(pickedHere.id) ? PlayButton.Reach.ON : reachOf(pickedHere.id));
        return PlayButton.resolve(scoped, picked, controlling, remembered);
    }

    /** The phone home's last screens list, as picker targets (with each screen's short name). */
    private List<TargetPicker.Target> cachedTargets() {
        return NowPlayingActivity.cachedScreens(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", ""));
    }

    /** What a screen last answered (ScreenMemory, fresh within 30 min): on, off, or not known. */
    private PlayButton.Reach reachOf(String device) {
        ScreenMemory.Record r = ScreenMemory.recall(this, device);
        return r == null ? PlayButton.Reach.UNKNOWN : reach(r.snapshot().reach);
    }

    private static PlayButton.Reach reach(ScreenSnapshot.Reach r) {
        switch (r) {
            case OFF: case NOT_ON: return PlayButton.Reach.OFF;
            case PLAYING_OR_PAUSED: case IDLE: return PlayButton.Reach.ON;
            default: return PlayButton.Reach.UNKNOWN;
        }
    }

    /** Asks the target screen what it is doing (off the main thread), remembers the answer, and re-binds the button. */
    private void recheck(Split split) {
        PlayButton.Target to = targetNow();
        if (to.phone() || !onTarget.isEmpty()) return;
        screenIo.execute(() -> {
            try { ScreenMemory.remember(this, to.id, new JSONObject(media.screenSession(to.id, 4000))); }
            catch (Exception unreachable) { return; }
            main.post(() -> { if (shownSplit == split) split.bind(); });
        });
    }

    /**
     * The action's tap: a screen is asked first whether it is on. Off or not answering, this phone plays
     * and the notice says so ("Office Screen is off · playing here"); it never plays on the wrong device
     * without saying. A scoped Browse plays on its screen as before.
     */
    private void checkThenPlay(PlayButton.Target to, Split split, java.util.function.Consumer<PlayButton.Target> run) {
        if (to.phone() || !onTarget.isEmpty()) { split.tapNotice = ""; split.bind(); run.accept(to); return; }
        screenIo.execute(() -> {
            ScreenSnapshot.Reach r;
            try {
                JSONObject reply = new JSONObject(media.screenSession(to.id, 3000));
                ScreenMemory.remember(this, to.id, reply);
                r = ScreenSnapshot.parse(reply).reach;
            } catch (Exception unreachable) { r = ScreenSnapshot.Reach.UNREACHABLE; }
            ScreenSnapshot.Reach reach = r;
            main.post(() -> {
                if (isDestroyed()) return;
                PlayButton.Reach known = reach(reach);
                if (known == PlayButton.Reach.ON) {
                    split.tapNotice = "";
                    split.bind();
                    run.accept(to);
                    return;
                }
                boolean unreachable = known == PlayButton.Reach.UNKNOWN;
                Log.i(TAG, "browse.play-target " + to.id + " " + reach + ": playing here");
                split.tapNotice = PlayButton.offAtTap(to.name, unreachable);
                split.bind();
                run.accept(phoneTarget());
            });
        });
    }

    /** The chip: the picker with the target ticked; a pick changes the chip and the remembered target, and plays nothing. */
    private void pickTarget(Split split) {
        action("play_target");
        PlayButton.Target now = targetNow();
        SharedPreferences home = getSharedPreferences("dayside.home", MODE_PRIVATE);
        String cachedJson = home.getString("screens", "");
        List<TargetPicker.Target> targets = new ArrayList<>();
        targets.add(new TargetPicker.Target(TargetPicker.LOCAL, PlayButton.PHONE_NAME, ""));
        targets.addAll(NowPlayingActivity.cachedScreens(cachedJson));
        TargetPicker.Shown shown = TargetPicker.show(this, t, targets, now.id, targets.size() == 1 ? "Looking for screens…" : "",
                media, main, (id, label, snapshot) -> {
                    ScreenMemory.Record r = ScreenMemory.decode(snapshot);
                    if (r != null && !TargetPicker.LOCAL.equals(id)) ScreenMemory.remember(this, id, r.reply);
                    // The short name from the freshest list (refreshScreens saves it before adding its rows).
                    String shortName = TargetPicker.shortNameOf(cachedTargets(), id);
                    String preposition = TargetPicker.prepositionOf(cachedTargets(), id);
                    pickedHere = new PlayButton.Candidate(id, label, shortName, preposition, PlayButton.Reach.UNKNOWN);
                    prefs().edit().putString(PREF_TARGET, id).putString(PREF_TARGET_NAME, label)
                            .putString(PREF_TARGET_SHORT, shortName).putString(PREF_TARGET_PREP, preposition).apply();
                    split.tapNotice = "";
                    split.bind();
                });
        refreshScreens(home, cachedJson, targets, 1, shown);
    }

    /** The speed note on the primary: its ink a step toward the fill. */

    private void primaryAction(ItemPage.Primary does, String inPlayer, PlayButton.Target to) {
        if (does == ItemPage.Primary.OPEN_PLAYER) {
            action("open_player");
            startActivity(new Intent(this, NowPlayingActivity.class).putExtra(NowPlayingActivity.EXTRA_TARGET, inPlayer)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP));
            return;
        }
        // Watched: from the start (the explicit place makes home start it over). Resume: home's queue knows the place.
        playTo(to, self(), title, subtitle, art, does == ItemPage.Primary.PLAY_AGAIN ? 0 : -1, false);
    }

    /**
     * The description: 15 sp in the secondary colour, two lines, ending in an inline "… More" (13 sp) when
     * it is cut; the whole text block is the target (its 4 dp padding above and below makes it 48 dp), and
     * Less closes it again. Null when home gave none.
     */
    private View itemSummary() {
        String summary = pageSummary();
        if (summary.isEmpty()) return null;
        int secondary = dev.daysidestation.dayside.shellkit.ThemeColors.mix(t.inkMuted, t.ink, 0.5);
        TextView text = sp(t.text(this, summary, Type.BODY, secondary, false), ItemPage.SECONDARY_SP);
        framePart("description", text);
        text.setPadding(0, dp(ItemPage.DESCRIPTION_PAD_DP), 0, dp(ItemPage.DESCRIPTION_PAD_DP));
        text.setMinHeight(dp(ItemPage.TARGET_DP));
        text.setMaxLines(ItemPage.DESCRIPTION_LINES);
        text.setEllipsize(TextUtils.TruncateAt.END);
        final boolean[] open = { false };
        final CharSequence[] shut = { null };
        Runnable draw = () -> {
            if (open[0]) {
                text.setMaxLines(Integer.MAX_VALUE);
                text.setEllipsize(null);
                text.setText(withLink(summary + " ", "Less"));
            } else {
                text.setMaxLines(ItemPage.DESCRIPTION_LINES);
                text.setEllipsize(TextUtils.TruncateAt.END);
                text.setText(shut[0] != null ? shut[0] : summary);
            }
        };
        // Once laid out: how much the two lines hold; cut there at a word, with "… More" inside them.
        text.post(() -> {
            int width = text.getWidth() - text.getPaddingLeft() - text.getPaddingRight();
            if (width <= 0) return;
            android.text.StaticLayout full = android.text.StaticLayout.Builder.obtain(summary, 0, summary.length(), text.getPaint(), width)
                    .setLineSpacing(text.getLineSpacingExtra(), text.getLineSpacingMultiplier()).setIncludePad(text.getIncludeFontPadding()).build();
            if (full.getLineCount() <= ItemPage.DESCRIPTION_LINES) return;
            int fit = full.getLineEnd(ItemPage.DESCRIPTION_LINES - 1);
            String cut = ItemPage.collapsed(summary, fit);
            // The 13 sp link is narrower than the 15 sp words it is counted as, so the cut fits the two lines.
            shut[0] = withLink(cut.substring(0, cut.length() - "More".length()), "More");
            text.setContentDescription(summary);
            text.setBackground(t.pressable(null));
            text.setOnClickListener(v -> {
                open[0] = !open[0];
                action(open[0] ? "summary_more" : "summary_less");
                draw.run();
            });
            UiTelemetry.tag(text, "browse.summary_more");
            draw.run();
        });
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        // The group gap above the words, less the text block's own padding.
        box.setPadding(0, dp(ItemPage.GAP_BETWEEN_GROUPS_DP - ItemPage.DESCRIPTION_PAD_DP), 0, 0);
        box.addView(text, new LinearLayout.LayoutParams(-1, -2));
        return box;
    }

    /** {@code head} then {@code link} in ink at 13 sp: the description's inline More or Less. */
    private CharSequence withLink(String head, String link) {
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(head);
        int at = b.length();
        b.append(link);
        b.setSpan(new android.text.style.ForegroundColorSpan(t.ink), at, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        b.setSpan(new android.text.style.AbsoluteSizeSpan(ItemPage.META_SP, true), at, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** The season's episodes, every page of them (a long season comes in pages): then the list is drawn. */
    private void loadCourse(String seasonId) {
        courseFor = seasonId;
        courseRows.clear();
        final String asked = parent;
        prefetchIo.execute(() -> {
            List<JSONObject> got = new ArrayList<>();
            String next = ShowContext.page(seasonId);
            for (int page = 0; next != null && page < 8; page++) {
                JSONArray items;
                try { items = new JSONObject(media.browse(next, 0, 50, WAIT_MS, "season")).optJSONArray("items"); }
                catch (Exception none) { break; }
                next = null;
                for (int i = 0; items != null && i < items.length(); i++) {
                    JSONObject r = items.optJSONObject(i);
                    if (r == null) continue;
                    String id = r.optString("id");
                    if (id.startsWith("m:")) next = id;
                    else if (id.startsWith("p:")) got.add(r);
                }
            }
            main.post(() -> {
                if (isFinishing() || isDestroyed() || !asked.equals(parent) || !seasonId.equals(courseFor)) return;
                courseRows.clear();
                courseRows.addAll(got);
                if (!got.isEmpty()) fillHeader();
            });
        });
    }


    /**
     * "In this course": two episodes before this one, this one ("Now viewing", not a link), five after
     * (ItemPage.window), then See all. Each row as the season page's (episodeRow).
     */
    private View courseList(SeriesLine series, String seasonId) {
        List<String> ids = new ArrayList<>();
        for (JSONObject r : courseRows) ids.add(contentIdOf(r.optString("id")));
        ItemPage.Window w = ItemPage.window(ids, contentIdOf(parent));
        if (!w.shows()) return null;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(0, dp(afterSummaryGap()), 0, 0);
        TextView heading = sp(t.text(this, ItemPage.listHeading(series), Type.LABEL, t.inkMuted, true), ItemPage.META_SP);
        heading.setAccessibilityHeading(true);
        heading.setPadding(0, 0, 0, dp(4));
        box.addView(heading);
        for (int i = w.from; i < w.to; i++) box.addView(episodeRow(courseRows.get(i), i == w.current, 0, i != w.current));
        JSONObject block = about == null ? null : about.optJSONObject("series");
        JSONObject ep = block == null ? null : block.optJSONObject("episode");
        int count = Math.max(courseRows.size(), ep == null ? 0 : ep.optInt("of", 0));
        TextView all = sp(link(ItemPage.seeAll(count), "browse.item_see_all", null), ItemPage.SECONDARY_SP);
        all.setTextColor(t.ink);
        all.setMinHeight(dp(ItemPage.TARGET_DP));
        all.setGravity(Gravity.CENTER_VERTICAL);
        final String seasonTitle = about == null ? "" : about.optString("seasonTitle", series == null ? "" : series.season());
        all.setOnClickListener(v -> openSeason(seasonId, seasonTitle));
        box.addView(all, new LinearLayout.LayoutParams(-2, -2));
        return box;
    }

    /**
     * An episode's row, here and on its season's page: the still filling its 16:9 slot flush with the margin
     * (4 dp corners, the place along its foot), "12. Title" in two lines, its length, "18 min left" or
     * "Watched", and a check when watched; 64 dp at least. {@code marked}: this page's own episode ("Now
     * viewing", not a link) or the season's begun one (its state in the accent). {@code startPad}: px from
     * the row's edge to the still (the season's list reaches into the margin by its own inset).
     */
    private View episodeRow(JSONObject n, boolean marked, int startPad, boolean opens) {
        return mediaRow(n, marked, startPad, opens, false, false);
    }

    /**
     * One row component for a season's episodes, the episode page's "In this course" and a show's seasons
     * (2026-12-11). The picture fills its slot at its own shape (a still 96 × 54 dp, a season's poster
     * 44 × 66 dp), 4 dp corners; badges 4 dp in, 12 sp white on black at 65 %: the number top-left ("12")
     * and the length or state bottom-right ("32 min", "5 min left", "✓ 32 min"; a season's "8 ep"); the place
     * line along its foot. Beside it, top-aligned with the picture, the title 15 sp ink at two lines at most and
     * the description 13 sp secondary in the lines left (RowWords). Every row is the picture and 4 dp above and
     * below (ItemPage.rowHeightDp), armed or not, whatever its words (phone 370): arming is the highlight, the
     * accent bar, the bold title and a › at the end, never a layout change.
     */
    /** @param armable a season's (or a show's) list: a tap arms the row, a hold opens it, the armed row opens in place */
    private View mediaRow(JSONObject n, boolean marked, int startPad, boolean opens, boolean poster, boolean armable) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.TOP);
        int rowH = dp(ItemPage.rowHeightDp(poster));
        row.setMinimumHeight(rowH);
        row.setPaddingRelative(startPad, dp(ItemPage.ROW_PAD_DP), startPad, dp(ItemPage.ROW_PAD_DP));
        int w = poster ? ItemPage.POSTER_ROW_W_DP : ItemPage.THUMB_W_DP, h = poster ? ItemPage.POSTER_ROW_H_DP : ItemPage.THUMB_H_DP;
        ImageView thumb = new ImageView(this);
        boolean watched = n.optBoolean("watched");
        long dur = n.optLong("durationSec", 0), resume = n.optLong("resumeSec", 0);
        int number = ItemPage.episodeOf(n);
        // A season with the household's counts: its progress line is the share watched, its badge "✓ 8 ep" once every one is.
        ItemPage.SeasonCounts counts = poster ? ItemPage.SeasonCounts.of(n) : null;
        float done = poster ? (counts.known ? counts.share() : (watched ? 1f : 0f)) : ItemPage.progress(resume, dur, watched);
        String corner = poster ? (counts.known ? ItemPage.seasonBadge(counts.episodes, counts.finished()) : ItemPage.seasonBadge(n.optInt("trackCount", 0), watched))
                : ItemPage.badge(dur, resume, watched);
        // The still is EpisodeRow's (the queue draws the same one): badges, corners, the place along its foot.
        android.widget.FrameLayout still = EpisodeRow.still(this, t, w, done, corner, poster ? 0 : number, thumb);
        row.addView(still, new LinearLayout.LayoutParams(dp(w), dp(h)));
        if (poster) loadCover(thumb, n.optString("artUrl", ""), 156);
        else loadStill(thumb, n.optString("artUrl", ""));
        String title = n.optString("title", "Untitled"), summary = n.optString("summary", "");
        int secondary = dev.daysidestation.dayside.shellkit.ThemeColors.mix(t.background, t.ink, 0.6);
        // The prefix its season's episodes share ("The Goal of Sexual Integration - ") is the list's, not each row's
        // (TitleParts, phone 370): the row says the rest, so two lines hold the words that differ.
        String rowTitle = poster ? title.trim() : TitleParts.split(title, listTitles()).title;
        TextView titleView = sp(t.text(this, rowTitle, Type.BODY, t.ink, marked), ItemPage.SECONDARY_SP);
        TextView about = sp(t.text(this, summary.trim().replaceAll("\\s+", " "), Type.LABEL, secondary, false), ItemPage.META_SP);
        boolean open = armable && marked;
        RowWords textCol = new RowWords(this, titleView, about, rowH - 2 * dp(ItemPage.ROW_PAD_DP));
        textCol.setPaddingRelative(dp(12), 0, dp(8), 0);
        row.addView(textCol, new LinearLayout.LayoutParams(0, rowH - 2 * dp(ItemPage.ROW_PAD_DP), 1));
        if (open) {
            // The armed row's › at its end, inside the same height: it opens the page (as a hold does).
            TextView go = sp(t.text(this, ItemPage.OPEN_GLYPH, Type.TITLE, t.ink, false), ItemPage.SECONDARY_SP + 5);
            go.setGravity(Gravity.CENTER);
            go.setBackground(t.pressable(null));
            go.setContentDescription(poster ? "Open season" : "Details");
            go.setOnClickListener(v -> { action(poster ? "open_season" : "open_episode"); openDetail(n, poster ? "season" : "episode", null); });
            UiTelemetry.tag(go, "browse.row_details");
            row.addView(go, new LinearLayout.LayoutParams(dp(40), rowH - 2 * dp(ItemPage.ROW_PAD_DP)));
        }
        if (open) {
            // Armed: the accent at 12 % and a 2 dp accent bar on its start edge.
            android.graphics.drawable.LayerDrawable armedLook = new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[] {
                    new android.graphics.drawable.ColorDrawable(DaysideTheme.withAlpha(t.primary, 0x1F)),
                    new android.graphics.drawable.ColorDrawable(t.primary) });
            armedLook.setLayerGravity(1, Gravity.START | Gravity.FILL_VERTICAL);
            armedLook.setLayerWidth(1, dp(2));
            row.setBackground(t.pressable(armedLook));
        } else if (marked) row.setBackground(opens ? t.pressable(DaysideTheme.round(DaysideTheme.withAlpha(t.ink, 0x14), dp(8)))
                : DaysideTheme.round(DaysideTheme.withAlpha(t.ink, 0x14), dp(8)));
        else row.setBackground(t.pressable(null));
        row.setTag(R.id.dayside_browse_row_id, n.optString("id"));
        if (armable || opens) {
            // Sideways: left opens the row's page, right goes up to this page's parent (RowSwipe). A tap still arms.
            String rowKind = RowSwipe.downKind(poster);
            String upWords = RowSwipe.upAction(parentWords());
            row.setTag(R.id.dayside_browse_row_up, upWords);
            int hintInk = dev.daysidestation.dayside.shellkit.ThemeColors.mix(t.background, t.ink, 0.6);
            row.setOnTouchListener(new RowDrag(RowSwipe.hint(RowSwipe.Drill.DOWN, null), RowSwipe.hint(RowSwipe.Drill.UP, parentWords()),
                    hintInk, ItemPage.META_SP * getResources().getDisplayMetrics().scaledDensity, d -> drill(d, n, rowKind)));
        }
        String spoken = poster ? title + (corner.isEmpty() ? "" : ", " + n.optInt("trackCount", 0) + " episodes") + (summary.isEmpty() ? "" : ". " + summary)
                : ItemPage.rowSpokenFull(number, title, dur, resume, watched, summary);
        if (armable) {
            // A tap arms, a hold opens; TalkBack: "Selected", double-tap to select, and Details as an action.
            String rowKind = poster ? "season" : "episode";
            row.setContentDescription(spoken + (marked ? ". Selected" : ""));
            row.setOnClickListener(v -> arm(n));
            row.setOnLongClickListener(v -> { action(poster ? "open_season" : "open_episode"); openDetail(n, rowKind, null); return true; });
            row.setAccessibilityDelegate(new View.AccessibilityDelegate() {
                @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                    super.onInitializeAccessibilityNodeInfo(host, info);
                    info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(
                            android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK, "select"));
                    drillActions(info);
                }

                @Override public boolean performAccessibilityAction(View host, int action, android.os.Bundle args) {
                    return drillAction(action, n, rowKind) || super.performAccessibilityAction(host, action, args);
                }
            });
            UiTelemetry.tag(row, poster ? "browse.season_row" : "browse.episode_row");
        } else if (opens) {
            row.setContentDescription(spoken);
            String rowKind = poster ? "season" : "episode";
            row.setOnClickListener(v -> { action(poster ? "open_season" : "open_episode"); openDetail(n, rowKind, null); });
            attachMenu(row, MediaKind.videoRowMenu(rowKind), n, rowKind);
            UiTelemetry.tag(row, poster ? "browse.season_row" : "browse.episode_row");
        } else {
            row.setContentDescription("Now viewing: " + spoken);
        }
        return row;
    }

    /** The titles of this page's episode rows (its list, or the episode page's course list): TitleParts' siblings. */
    private List<String> listTitles() {
        List<String> out = new ArrayList<>();
        for (JSONObject r : rows) out.add(r.optString("title", ""));
        for (JSONObject r : courseRows) out.add(r.optString("title", ""));
        return out;
    }

    /** TalkBack's "Open" and "Up to <parent>" on a row: what a swipe left and right do. */
    private void drillActions(android.view.accessibility.AccessibilityNodeInfo info) {
        info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(R.id.dayside_browse_row_details, "Open"));
        info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(R.id.dayside_browse_row_up, RowSwipe.upAction(parentWords())));
    }

    private boolean drillAction(int action, JSONObject n, String rowKind) {
        if (action == R.id.dayside_browse_row_details) { drill(RowSwipe.Drill.DOWN, n, rowKind); return true; }
        if (action == R.id.dayside_browse_row_up) { drill(RowSwipe.Drill.UP, n, rowKind); return true; }
        return false;
    }

    /** A picture's badge: 12 sp white on black at 65 %, 4 dp corners. */
    private TextView badge(String words) { return EpisodeRow.badge(this, t, words); }

    private android.widget.FrameLayout.LayoutParams badgeAt(int gravity) { return EpisodeRow.badgeAt(this, gravity); }

    /** Asks home, once per item, the speed it remembers for {@code cid}'s course (the playback settings layer). */
    private void askRate(String cid) {
        if (cid == null || cid.isEmpty() || cid.equals(rateFor)) return;
        rateFor = cid;
        leafRate = -1f;
        final String page = parent;
        io.execute(() -> {
            PayloadSettings layer = new PayloadSettings(media);
            ContextSpeed.Item item = new ContextSpeed.Item(cid, "", "", true, true);
            ContextSpeed.Answer a = layer.resolve(item);
            // The same reply (PayloadSettings reuses it): the course's quality and the item's rungs.
            ContextQuality.Answer q = layer.quality().resolve(item);
            main.post(() -> {
                if (isFinishing() || isDestroyed() || !page.equals(parent) || !cid.equals(rateFor)) return;
                if (q != null) leafQuality = q;
                if (a != null) leafRate = a.rate;
                if (a == null && q == null) return;
                settings().answered(a == null ? -1f : a.rate, q == null ? null : q.quality);
                if (shownSplit != null) shownSplit.bind();
            });
        });
    }

    // ── a season's or a show's page (the same frame) ───────────────────────

    /** The begun episode a season's button resumes (its row is marked), "" for none. */
    private String seasonFocus = "";

    /** The episodes of a season's page, in order (its rows that play). */
    private List<JSONObject> episodeRows() {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : rows) if (r.optString("id").startsWith("p:") && "episode".equals(r.optString("kind"))) out.add(r);
        return out;
    }

    /** The season's button over its rows now, and the episode it resumes (seasonFocus). */
    private ItemPage.SeasonButton seasonButton() {
        List<JSONObject> eps = episodeRows();
        List<ItemPage.Episode> list = new ArrayList<>();
        List<String> ids = new ArrayList<>();
        for (JSONObject r : eps) { list.add(ItemPage.Episode.of(r)); ids.add(r.optString("id")); }
        ItemPage.SeasonButton def = ItemPage.seasonPrimary(list, leafRate);
        // Opened from a Continue card: its episode is armed (by its content id: the row's id may name it otherwise).
        if (armedId.isEmpty() && armActive()) {
            for (String rowId : ids) if (rowId.equals(armId) || contentIdOf(rowId).equals(armContent)) { armedId = rowId; break; }
        }
        // The armed row (a tap on this page) names what the button plays; on open it is the button's own.
        int at = ItemPage.armedIndex(ids, armedId, def.index);
        ItemPage.SeasonButton b = at >= 0 && at != def.index ? ItemPage.armed(list.get(at), at, leafRate) : def;
        seasonFocus = b.index >= 0 ? ids.get(b.index) : "";
        // With the episode's title ("Resume E3 · Forest Cabin Fireplace"), never the season's (phone 386).
        if (b.index >= 0) ItemPage.ladder(b, list.get(b.index), eps.get(b.index).optString("title", ""),
                dev.daysidestation.dayside.shellkit.Lexicon.season(onlySeason ? seasonOwnTitle : title)
                        == dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE);
        return b;
    }

    /** A row tapped on this page's list (a season's episode, a show's season): "" for none. Never kept past the page. */
    private String armedId = "";

    /** The Continue card's arming (EXTRA_ARM_*): "" for none. Only on the page it was opened for (a swipe leaves it). */
    private String armId = "", armContent = "", armHead = "", armTime = "", armTextKind = "", armParent = "";

    private boolean armActive() { return !armId.isEmpty() && armParent.equals(parent); }

    /** A show's seasons in order (its rows that open a season). */
    private List<JSONObject> seasonRows() {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : rows) if ("season".equals(r.optString("kind")) && !r.optString("id").startsWith("m:")) out.add(r);
        return out;
    }

    /**
     * A show's list header: "5 seasons" and how far the household is: "2 started · 1 finished · 31 h left" from
     * the seasons' counts (home 2026-12-11, ItemPage.showProgress); from an older home, "2 finished" alone.
     */
    private void showListHeader() {
        List<JSONObject> seasons = seasonRows();
        int finished = 0;
        for (JSONObject r : seasons) if (r.optBoolean("watched")) finished++;
        int count = seasons.isEmpty() ? rowCount : seasons.size();
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(ItemPage.GAP_BETWEEN_GROUPS_DP), 0, dp(ItemPage.GAP_IN_GROUP_DP));
        String counted = ItemPage.showProgress(seasonCounts(seasons));
        // The count is on the poster (seasonBadge): the list's own heading just names it.
        String left = count > 0 ? "Seasons" : "", right = counted != null ? counted : ItemPage.showSummary(finished, seasons.size());
        TextView c = sp(t.text(this, left, Type.LABEL, DaysideTheme.withAlpha(t.ink, 0xCC), false), ItemPage.META_SP);
        c.setSingleLine(true);
        c.setAccessibilityHeading(true);
        row.addView(c, new LinearLayout.LayoutParams(-2, -2));
        row.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1));
        TextView sum = sp(t.text(this, right, Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
        sum.setSingleLine(true);
        row.addView(sum, new LinearLayout.LayoutParams(-2, -2));
        row.setContentDescription(left + (right.isEmpty() ? "" : ". " + right));
        headerBox.addView(row, new LinearLayout.LayoutParams(-1, -2));
        framePart("list header", row);
        seasonBadge();
        if (fixedPanel()) {
            panelFoot.removeAllViews();
            View rule = new View(this);
            rule.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x14));
            panelFoot.addView(rule, new LinearLayout.LayoutParams(-1, dp(1)));
        }
    }

    /** Each season row's household counts (ItemPage.SeasonCounts), in order. */
    private static List<ItemPage.SeasonCounts> seasonCounts(List<JSONObject> seasons) {
        List<ItemPage.SeasonCounts> out = new ArrayList<>();
        for (JSONObject r : seasons) out.add(ItemPage.SeasonCounts.of(r));
        return out;
    }

    /** A show's armed season: the one tapped, else the one to resume (ItemPage.resumeSeason), else the first. */
    private JSONObject showArmed() {
        List<JSONObject> seasons = seasonRows();
        List<String> ids = new ArrayList<>();
        for (JSONObject r : seasons) ids.add(r.optString("id"));
        int resume = ItemPage.resumeSeason(seasonCounts(seasons));
        int at = ItemPage.armedIndex(ids, armedId, seasons.isEmpty() ? -1 : Math.max(0, resume));
        JSONObject n = at >= 0 ? seasons.get(at) : null;
        seasonFocus = n == null ? "" : n.optString("id");
        return n;
    }

    /**
     * A tap on a row of a season's list (or a show's): it is armed, not opened. The highlight moves to it,
     * it opens in place (its whole description, Details ›), the button names it, TalkBack says the button's
     * new words, and the row is scrolled into view. A hold opens its page.
     */
    private void arm(JSONObject n) {
        String id = n.optString("id");
        if (id.equals(seasonFocus)) return;
        armedId = id;
        action("arm");
        if (focusLayout != null) stopFocus("armed");
        // Arming is no layout change (rows are one height, phone 370): the highlight moves, nothing animates open.
        if ("season".equals(kind)) seasonButton(); else showArmed();
        keyed.show(new ArrayList<>(rows));
        fillHeader();
        if (shownSplit != null) scroller.announceForAccessibility(shownSplit.head.getText());
        scroller.postDelayed(() -> {
            for (int i = 0; i < results.getChildCount(); i++) {
                View v = results.getChildAt(i);
                if (!id.equals(v.getTag(R.id.dayside_browse_row_id))) continue;
                int top = 0;
                for (View p = v; p != null && p != scroller; p = p.getParent() instanceof View ? (View) p.getParent() : null) top += p.getTop();
                int bottom = top + v.getHeight(), y = scroller.getScrollY(), h = scroller.getHeight();
                if (top < y) scroller.smoothScrollTo(0, top);
                else if (bottom > y + h) scroller.smoothScrollTo(0, Math.min(top, bottom - h));
                return;
            }
        }, 180);
    }

    /**
     * A season's or a show's page in the episode page's frame: the bar is Back, the show muted, ⋮ (Shuffle
     * play on… for a show or a numbered season; a course is never shuffled). A landscape backdrop runs edge
     * to edge under the bar, else the poster sits at the start with the title and facts beside it. Then one
     * primary that says what it plays, Play on… beside it, and the description; the rows follow.
     */
    private void seasonHeader() {
        int inset = dp(ItemPage.insetDp(WindowClass.of(this).marginDp()));
        // The panel: the poster 8 dp under the bar, the button 16 dp under it, the list header 16 dp under that.
        headerBox.setPaddingRelative(inset, 0, inset, 0);
        boolean season = "season".equals(kind);
        // A season standing for its show is titled by the show: its own title says whether it is a course (OneSeason).
        boolean course = season && ItemPage.isCourse(onlySeason ? seasonOwnTitle : title);
        leafSet = new MediaKind.ActionSet(MediaKind.Action.PLAY, java.util.Collections.singletonList(MediaKind.Action.PLAY_ON),
                course ? java.util.Collections.emptyList() : java.util.Collections.singletonList(MediaKind.Action.SHUFFLE_ON));
        showBarMore(!leafSet.overflow.isEmpty());
        courseWords = season ? (about != null && !about.optString("show", "").isEmpty() ? about.optString("show") : subtitle) : "";

        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        TextView name = sp(t.text(this, title, Type.TITLE, t.ink, true), ItemPage.TITLE_SP);
        // Held until the page knows whether it stands for its show (knownShow): its place kept, nothing shown.
        if (titleHeld) name.setVisibility(View.INVISIBLE);
        name.setMaxLines(ItemPage.TITLE_LINES);
        name.setEllipsize(TextUtils.TruncateAt.END);
        name.setPadding(0, 0, 0, dp(ItemPage.GAP_IN_GROUP_DP));
        name.setAccessibilityHeading(true);
        words.addView(name);
        framePart("title", name);
        bigTitle(name);
        String facts;
        if (season) {
            // Its length and year; the counts are the list header's (listHeader).
            long total = 0;
            for (JSONObject r : episodeRows()) total += Math.max(0, r.optLong("durationSec", 0));
            facts = ItemPage.seasonLength(total, about == null ? 0 : about.optInt("year", 0));
        } else {
            facts = VideoHeader.byLine(kind, subtitle, about, childRows());
        }
        TextView factsLine = sp(t.text(this, facts.isEmpty() ? " " : facts, Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
        // One line, there from the first frame (" " until home answers): its words arriving move nothing.
        factsLine.setSingleLine(true);
        factsLine.setEllipsize(TextUtils.TruncateAt.END);
        words.addView(factsLine);
        framePart("facts", factsLine);

        String backdrop = about == null ? "" : about.optString("backdrop", "");
        String poster = about != null && art.isEmpty() ? about.optString("art", "") : art;
        // A season's or a show's panel is always its 2:3 poster with the words beside it, from the first frame:
        // a backdrop arriving with home's answer would turn it into another page (a layout shift).
        heroFixed = true;
        boolean beside = hero(poster, true, 0f, words);
        heroFixed = false;

        if (season) {
            ItemPage.SeasonButton b = seasonButton();
            List<JSONObject> eps = episodeRows();
            final JSONObject target = b.index >= 0 ? eps.get(b.index) : null;
            int glyph = b.fromStart ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay : R.drawable.dayside_np_play;
            headerBox.addView(actionRow(glyph, b, true, !course, (to, shuffle) -> {
                // Shuffle on (a numbered season): the season itself, shuffled.
                if (shuffle || target == null) { playTo(to, self(), title, subtitle, art, -1, shuffle); return; }
                // The episode the button names, inside its season (the queue goes on from it); Start over from 0.
                playTo(to, target.optString("id"), target.optString("title"), title, target.optString("artUrl", art), b.fromStart ? 0 : -1, false);
            }));
            if (!eps.isEmpty()) askRate(contentIdOf(eps.get(0).optString("id")));
        } else {
            // A show: the armed season (the first on open) is what Play plays; Shuffle is the show's.
            final JSONObject armed = showArmed();
            ItemPage.Words w = armed == null ? new ItemPage.Words("Play", "", "", "", "Play " + title)
                    : ItemPage.showSeason(armed.optString("title"), ItemPage.SeasonCounts.of(armed));
            headerBox.addView(actionRow(R.drawable.dayside_np_play, w, true, true, (to, shuffle) -> {
                if (shuffle || armed == null) { playTo(to, self(), title, subtitle, art, -1, shuffle); return; }
                playTo(to, armed.optString("id"), armed.optString("title"), title, armed.optString("artUrl", art), -1, false);
            }));
        }
        summaryBelow = !beside;
        View summary = beside ? null : itemSummary();
        if (summary != null) headerBox.addView(summary);
        // The list header at the panel's foot: "31 episodes", the progress words, and the progress line on the edge.
        listHeader(season);
    }

    /**
     * The season list's header, the fixed panel's last line (16 dp under the button): "31 episodes" on the
     * left (13 sp, ink at 80 %), the progress end-aligned (13 sp muted, ItemPage.summaries, the longest that
     * fits), then on the panel's edge a 2 dp line of the shares (watched ink 60 %, in progress 30 %, the rest
     * 10 %) and a 1 dp divider at 8 % ink. At most 32 dp with the line.
     */
    private void listHeader(boolean season) {
        if (!season) { showListHeader(); return; }
        List<ItemPage.Episode> list = new ArrayList<>();
        for (JSONObject r : episodeRows()) list.add(ItemPage.Episode.of(r));
        // Before the list: the count the tapped row knew (rowCount), so the header's words are there on the first frame.
        ItemPage.Progress p = ItemPage.progress(list, about == null ? rowCount : about.optInt("children", rowCount));
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(ItemPage.GAP_BETWEEN_GROUPS_DP), 0, dp(ItemPage.GAP_IN_GROUP_DP));
        TextView count = sp(t.text(this, p.count > 0 ? ItemPage.countWords(p.count) : "", Type.LABEL, DaysideTheme.withAlpha(t.ink, 0xCC), false), ItemPage.META_SP);
        count.setSingleLine(true);
        count.setAccessibilityHeading(true);
        row.addView(count, new LinearLayout.LayoutParams(-2, -2));
        row.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1));
        final String[] options = ItemPage.summaries(p);
        TextView summary = sp(t.text(this, options.length == 0 ? "" : options[0], Type.LABEL, t.inkMuted, false), ItemPage.META_SP);
        summary.setSingleLine(true);
        row.addView(summary, new LinearLayout.LayoutParams(-2, -2));
        row.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> {
            if (r - l == or - ol) return;
            float room = (r - l) - count.getPaint().measureText(count.getText().toString()) - dp(ItemPage.GAP_BUTTONS_DP);
            String fit = ItemPage.summaryFor(options, room, s -> summary.getPaint().measureText(s));
            if (!fit.contentEquals(summary.getText())) v.post(() -> summary.setText(fit));
        });
        row.setContentDescription(ItemPage.countWords(p.count) + ". " + (options.length == 0 ? "" : options[0]));
        row.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        headerBox.addView(row, new LinearLayout.LayoutParams(-1, -2));
        listHeaderRow = row;
        framePart("list header", row);
        // The edge: the progress line, then the divider, full width under the panel.
        panelFoot.removeAllViews();
        LinearLayout line = new LinearLayout(this);
        float w = p.watchedShare(), b = p.inProgressShare(), rest = Math.max(0f, 1f - w - b);
        int[] alphas = { 0x99, 0x4D, 0x1A };
        float[] shares = { w, b, rest };
        for (int i = 0; i < 3; i++) {
            if (shares[i] <= 0f) continue;
            View part = new View(this);
            part.setBackgroundColor(DaysideTheme.withAlpha(t.ink, alphas[i]));
            line.addView(part, new LinearLayout.LayoutParams(0, -1, shares[i]));
        }
        line.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        panelFoot.addView(line, new LinearLayout.LayoutParams(-1, dp(ItemPage.LIST_LINE_DP)));
        View divider = new View(this);
        divider.setBackgroundColor(DaysideTheme.withAlpha(t.ink, 0x14));
        panelFoot.addView(divider, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1))));
    }

    /** The season list's header row (frame log). */
    private View listHeaderRow;

    /** The gap from the description to what follows: the list gap, less the description block's own padding. */
    private int afterSummaryGap() {
        boolean summary = summaryBelow && !pageSummary().isEmpty();
        return ItemPage.LIST_GAP_DP - (summary ? ItemPage.DESCRIPTION_PAD_DP : 0);
    }

    /**
     * The scroll to the season's begun episode (2026-12-11: the page opened at episode 1 with 12 off screen).
     * It was posted once, right after the header was rebuilt, before the rows had a layout: their tops were 0
     * and nothing moved, and it never tried again. Now it waits for a layout in which the row has a height,
     * puts the row a third down the viewport (ItemPage.scrollTarget), and keeps it there through later layouts
     * (the about landing, a page of rows) until the person touches the page or {@link #FOCUS_HOLD_MS} pass.
     */
    private boolean focusDone;
    private long focusSince;
    private static final long FOCUS_HOLD_MS = 4000;
    private android.view.ViewTreeObserver.OnGlobalLayoutListener focusLayout;

    private void showFocus() {
        if (focusDone || seasonFocus.isEmpty() || focusLayout != null) return;
        focusSince = SystemClock.elapsedRealtime();
        focusLayout = this::placeFocus;
        scroller.getViewTreeObserver().addOnGlobalLayoutListener(focusLayout);
        scroller.requestLayout();
        // The hold ends on its own, logged, even when no layout follows.
        main.postDelayed(() -> stopFocus("held"), FOCUS_HOLD_MS);
    }

    /**
     * ux-standard §2.7, nothing jumps (phone 388: browse.layout-shift "armed row" -97 dp on a season opened from
     * Continue watching: the page drew at its top, then the scroll to the begun episode moved it). A season page's
     * list is INVISIBLE until it is positioned: the resumed row placed, no row to place, the hold stopped, or
     * {@link #POSITION_MAX_MS} at most. Its first visible frame is already where it stays.
     */
    private boolean positioned = true;
    private long positionSince;
    static final long POSITION_MAX_MS = 700;

    private void holdUntilPositioned() {
        if (!"season".equals(kind) || !video() || !detail()) return;
        positioned = false;
        positionSince = SystemClock.elapsedRealtime();
        scroller.setVisibility(View.INVISIBLE);
        main.postDelayed(() -> revealPositioned("deadline"), POSITION_MAX_MS);
    }

    private void revealPositioned(String why) {
        if (positioned) return;
        positioned = true;
        scroller.setVisibility(View.VISIBLE);
        long ms = SystemClock.elapsedRealtime() - positionSince;
        Log.i(TAG, "browse.positioned " + why + " " + ms + "ms");
        try { UiTelemetry.event("Browse", "browse.positioned", new JSONObject().put("why", why).put("ms", ms).put("kind", kind)); }
        catch (org.json.JSONException ignored) { }
    }

    /** Where the hold put the page (-1: not yet). A move away from it with no touch is logged with its stack, once. */
    private int focusY = -1;
    private boolean focusMoveLogged;

    /** Called from the scroller's scroll listener: a jump away from the resumed row while it is held. */
    private void focusScrolled(int y, int oldY) {
        if (focusDone || focusY < 0 || y == focusY || oldY != focusY || focusMoveLogged) return;
        focusMoveLogged = true;
        Log.i(TAG, "browse.scroll-to-resume moved " + oldY + "->" + y + " with no touch", new Throwable("who scrolled"));
    }

    /** What the visible scroller says, {@code ms} after the scroll: its scrollY against the target, re-applied if it moved. */
    private void checkFocus(long ms) {
        main.postDelayed(() -> {
            if (isDestroyed() || focusY < 0) return;
            View content = scroller.getChildAt(0);
            int now = scroller.getScrollY();
            boolean held = !focusDone || "held".equals(focusWhy);
            boolean reapply = now != focusY && !"touched".equals(focusWhy);
            Log.i(TAG, "browse.scroll-to-resume check +" + ms + "ms first " + firstVisible() + " scrollY=" + now + " target=" + focusY + " content=" + (content == null ? 0 : content.getHeight())
                    + " viewport=" + scroller.getHeight() + " shown=" + scroller.isShown() + " attached=" + scroller.isAttachedToWindow()
                    + " stop=" + (focusWhy.isEmpty() ? "-" : focusWhy) + (reapply ? " reapplied" : ""));
            if (reapply && held) scroller.scrollTo(0, focusY);
            try {
                UiTelemetry.event("Browse", "browse.scroll-to-resume.check", new JSONObject().put("ms", ms).put("scrollY", now).put("target", focusY)
                        .put("reapplied", reapply));
            } catch (org.json.JSONException ignored) { }
        }, ms);
    }

    private String focusWhy = "";

    private void placeFocus() {
        if (focusDone || isDestroyed()) return;
        if (SystemClock.elapsedRealtime() - focusSince > FOCUS_HOLD_MS) { stopFocus("held"); return; }
        int index = -1;
        View row = null;
        for (int i = 0; i < results.getChildCount(); i++) {
            View v = results.getChildAt(i);
            if (seasonFocus.equals(v.getTag(R.id.dayside_browse_row_id))) { index = i; row = v; break; }
        }
        if (row == null || row.getHeight() == 0 || scroller.getHeight() == 0) return;   // not laid out yet: the next layout
        int top = 0;
        for (View v = row; v != null && v != scroller; v = v.getParent() instanceof View ? (View) v.getParent() : null) top += v.getTop();
        View content = scroller.getChildAt(0);
        int max = content == null ? 0 : Math.max(0, content.getHeight() - scroller.getHeight());
        int y = ItemPage.listScroll(top, row.getHeight(), index <= firstEpisodeIndex() ? 0 : 1, max);
        boolean applied = y != scroller.getScrollY();
        if (applied) scroller.scrollTo(0, y);
        revealPositioned(applied ? "scrolled" : "in-place");
        boolean first = focusY < 0;
        focusY = y;
        if (first) { checkFocus(500); checkFocus(2000); }
        if (!focusLogged || applied) {
            focusLogged = true;
            Log.i(TAG, "browse.scroll-to-resume row=" + index + " y=" + y + " applied=" + applied);
            try {
                UiTelemetry.event("Browse", "browse.scroll-to-resume", new JSONObject().put("row", index).put("y", y).put("applied", applied)
                        .put("viewport", scroller.getHeight()).put("max", max));
            } catch (org.json.JSONException ignored) { }
        }
    }

    private boolean focusLogged;

    /** The index in {@link #results} of the first episode row (the season's first). */
    private int firstEpisodeIndex() {
        for (int i = 0; i < results.getChildCount(); i++) {
            Object id = results.getChildAt(i).getTag(R.id.dayside_browse_row_id);
            if (id instanceof String && ((String) id).startsWith("p:")) return i;
        }
        return 0;
    }

    /** The first row showing at the list's top edge and how much of it is above the edge: "row=10 offset=93px". */
    private String firstVisible() {
        int y = scroller.getScrollY();
        for (int i = 0; i < results.getChildCount(); i++) {
            View v = results.getChildAt(i);
            int top = 0;
            for (View p = v; p != null && p != scroller; p = p.getParent() instanceof View ? (View) p.getParent() : null) top += p.getTop();
            if (top + v.getHeight() > y) return "row=" + i + " offset=" + (y - top) + "px of " + v.getHeight();
        }
        return "row=- offset=-";
    }

    private void stopFocus(String why) {
        if (focusDone) return;
        focusDone = true;
        focusWhy = why;
        if (focusLayout != null) scroller.getViewTreeObserver().removeOnGlobalLayoutListener(focusLayout);
        focusLayout = null;
        revealPositioned("stop-" + why);
        Log.i(TAG, "browse.scroll-to-resume stop " + why + " scrollY=" + scroller.getScrollY());
    }

    /** Right of a collection's cover: its by-line, a book's progress, the primary, then the icons and ⋮. */
    private void collectionSide(LinearLayout side, MediaKind.ActionSet set, JSONObject cont) {
        String by = byLine();
        // An album's or a book's by-line always keeps its one line, at the height it has as a
        // link (DetailLook.slots): home's about landing, or not, never moves the list.
        DetailLook.Slots slots = DetailLook.slots(kind, true);
        final boolean vid = MediaKind.isVideo(kind);
        if (!by.isEmpty() || slots.bylineLines > 0 || vid) {
            TextView facts = t.text(this, by.isEmpty() ? "\u00A0" : by, Type.BODY, t.inkMuted, false);
            facts.setTag("facts");
            facts.setMaxLines(vid ? 3 : slots.bylineLines > 0 ? slots.bylineLines : 2);
            facts.setEllipsize(TextUtils.TruncateAt.END);
            if (slots.bylineLines > 0) { facts.setMinHeight(dp(32)); facts.setGravity(Gravity.CENTER_VERTICAL); }
            linkArtist(facts);
            side.addView(facts);
        }
        if ("book".equals(kind)) {
            // A book: how far in and what is left (filled once its parts are known); a scripture
            // book: its chapters and their time ("22 chapters · 3 h 10 min", readalong spec 8.2).
            String chapters = textBook() ? ChapterGrid.headerLine(textLevel, rows) : "";
            progressLine = t.text(this, chapters.isEmpty() ? " " : chapters, Type.LABEL, t.inkMuted, false);
            progressLine.setPadding(0, dp(2), 0, 0);
            side.addView(progressLine);
        }
        // A video is never kept: no keep line, no reserved place for one.
        String autoLine = vid ? "" : KeepLabels.collectionLine(this, contentIdOf(parent));
        // The keep line keeps its place even when empty: a keep landing redraws it in place.
        if (!autoLine.isEmpty() || (slots.keepLines > 0 && !vid)) {
            TextView keepLine = t.text(this, autoLine.isEmpty() ? "\u00A0" : autoLine, Type.LABEL, t.inkMuted, false);
            keepLine.setMaxLines(1);
            keepLine.setEllipsize(TextUtils.TruncateAt.END);
            side.addView(keepLine);
        }
        // One row of actions along the cover's bottom edge (owner, 2026-12-16: the play button floating
        // alone over a loose row of icons was sloppy): the icons from the left, ⋮ after them, and the
        // round play at the row's right end. Armed from a Continue card, the split button under the
        // cover is the one play (no round one here).
        boolean primary = set.primary != null && !armActive();
        if (primary || !set.secondary.isEmpty() || !set.overflow.isEmpty()) {
            side.setMinimumHeight(dp(COVER_DP));
            side.addView(new View(this), new LinearLayout.LayoutParams(-1, 0, 1));
            LinearLayout bar = new LinearLayout(this);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            for (MediaKind.Action a : set.secondary) bar.addView(secondaryButton(a), new LinearLayout.LayoutParams(dp(40), dp(44)));
            if (!set.overflow.isEmpty()) {
                ImageButton more = iconButton(R.drawable.dayside_np_more, "More actions for " + title);
                more.setOnClickListener(v -> overflow(v, set.overflow));
                UiTelemetry.tag(more, "browse.overflow");
                bar.addView(more, new LinearLayout.LayoutParams(dp(40), dp(44)));
            }
            bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
            if (primary) bar.addView(primaryButton(set.primary, cont), new LinearLayout.LayoutParams(dp(56), dp(56)));
            side.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    /**
     * Right of a person's portrait: the facts, then the summary in the lines that fit beside the
     * portrait (DetailLook.summaryLines) with More under it. More opens the rest below the
     * portrait, full width; with no summary the facts sit alone, centred. While home's answer
     * is on its way the summary's lines are kept blank. Answers the view for the rest (or null).
     */
    private TextView personSide(LinearLayout side, boolean loading) {
        String summary = about == null ? "" : about.optString("summary", "");
        boolean withSummary = !summary.isEmpty() || loading;
        side.setGravity(withSummary ? Gravity.TOP : Gravity.CENTER_VERTICAL);
        String line = RowLine.facts(kind, about, childRows());
        // The facts line is always there (blank until home answers): it never pushes the header.
        TextView facts = t.text(this, line.isEmpty() ? " " : line, Type.BODY, t.inkMuted, false);
        facts.setTag("facts");
        facts.setMaxLines(2);
        facts.setEllipsize(TextUtils.TruncateAt.END);
        side.addView(facts);
        if (!withSummary) return null;
        TextView text = t.text(this, loading ? " " : summary, Type.BODY, t.ink, false);
        text.setPadding(0, dp(6), 0, 0);
        text.setEllipsize(TextUtils.TruncateAt.END);
        text.setMaxLines(1);
        if (loading) text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        side.addView(text, new LinearLayout.LayoutParams(-1, 0, 1));
        TextView more = link("More", "browse.summary_more", null);
        more.setTextColor(t.inkMuted);
        more.setPadding(0, dp(2), dp(16), 0);
        more.setVisibility(View.INVISIBLE);
        side.addView(more);
        if (loading) return null;
        TextView rest = t.text(this, "", Type.BODY, t.ink, false);
        rest.setPadding(0, dp(2), 0, 0);
        rest.setVisibility(View.GONE);
        final int[] cut = { 0 };
        more.setOnClickListener(v -> {
            boolean open = rest.getVisibility() != View.VISIBLE;
            action(open ? "summary_more" : "summary_less");
            // Open: the lines beside the portrait read on into the rest below (no "…" between them).
            text.setEllipsize(open ? null : TextUtils.TruncateAt.END);
            more.setText(open ? "Less" : "More");
            if (!open) { rest.setVisibility(View.GONE); return; }
            // The rest starts where the lines beside the portrait end, as the text itself broke them.
            text.post(() -> {
                android.text.Layout shown = text.getLayout();
                int n = shown == null ? 0 : Math.min(text.getMaxLines(), shown.getLineCount());
                if (n > 0 && text.getVisibility() == View.VISIBLE) cut[0] = shown.getLineEnd(n - 1);
                rest.setText(DetailLook.rest(summary, cut[0]));
                rest.setVisibility(View.VISIBLE);
            });
        });
        // The clamp, once the side's height and width are known (and again when the facts wrap).
        side.addOnLayoutChangeListener((v, l, tp, r, b, ol, ot, or, ob) -> {
            int width = text.getWidth() - text.getPaddingLeft() - text.getPaddingRight();
            if (width <= 0) return;
            int lines = DetailLook.summaryLines(side.getHeight(), facts.getHeight() + text.getPaddingTop(), more.getHeight(), text.getLineHeight());
            android.text.StaticLayout full = android.text.StaticLayout.Builder.obtain(summary, 0, summary.length(), text.getPaint(), width)
                    .setLineSpacing(text.getLineSpacingExtra(), text.getLineSpacingMultiplier()).setIncludePad(text.getIncludeFontPadding())
                    .setBreakStrategy(text.getBreakStrategy()).setHyphenationFrequency(text.getHyphenationFrequency()).build();
            boolean cutShort = full.getLineCount() > lines;
            int at = !cutShort ? summary.length() : lines <= 0 ? 0 : full.getLineEnd(lines - 1);
            if (text.getMaxLines() == Math.max(1, lines) && cut[0] == at) return;
            cut[0] = at;
            v.post(() -> {
                text.setVisibility(lines <= 0 ? View.INVISIBLE : View.VISIBLE);
                text.setMaxLines(Math.max(1, lines));
                more.setVisibility(cutShort ? View.VISIBLE : View.INVISIBLE);
                if (rest.getVisibility() == View.VISIBLE) rest.setText(DetailLook.rest(summary, at));
            });
        });
        return rest;
    }

    /**
     * A person's action row under the portrait: the primary (the round play with "Continue
     * <book>", Shuffle for an artist) or nothing, and the ⋮ at the end. Its height is kept
     * while home's answer is on its way, so the Continue that arrives moves nothing.
     */
    private View personActions(MediaKind.ActionSet set, JSONObject cont, boolean loading) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(64));
        row.setPadding(0, dp(8), 0, 0);
        MediaKind.Action primary = set.primary == MediaKind.Action.CONTINUE && cont == null ? null : set.primary;
        if (primary != null && !loading) {
            View b = primaryButton(primary, cont);
            row.addView(b, new LinearLayout.LayoutParams(dp(56), dp(56)));
            String words = primary == MediaKind.Action.CONTINUE ? "Continue " + cont.optString("title")
                    : primary == MediaKind.Action.SHUFFLE_ARTIST ? "Shuffle " + title : "Play";
            TextView label = t.text(this, words, Type.BODY, t.ink, true);
            label.setPadding(dp(12), 0, dp(8), 0);
            label.setMaxLines(2);
            label.setEllipsize(TextUtils.TruncateAt.END);
            label.setGravity(Gravity.CENTER_VERTICAL);
            label.setMinHeight(dp(48));
            label.setBackground(t.pressable(null));
            label.setOnClickListener(v -> b.performClick());
            label.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            row.addView(label, new LinearLayout.LayoutParams(0, -2, 1));
        } else {
            row.addView(new View(this), new LinearLayout.LayoutParams(0, dp(56), 1));
        }
        ImageButton more = iconButton(R.drawable.dayside_np_more, "More actions for " + title);
        more.setOnClickListener(v -> overflow(v, set.overflow));
        UiTelemetry.tag(more, "browse.overflow");
        row.addView(more, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return row;
    }

    /** The header's cover; its colour tints the page, the bar and the primary (DetailLook). */
    private void loadHeaderCover(ImageView into, String url) {
        into.setTag(url);
        if (url == null || url.isEmpty()) { into.setImageDrawable(null); applyAccent(dev.daysidestation.dayside.shellkit.CoverColor.NONE, ""); return; }
        Bitmap hit = dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, 320);
        if (hit != null) { into.setImageBitmap(hit); applyAccent(url.equals(accentUrl) ? coverAccent : accentOf(hit), url); return; }
        covers.execute(() -> {
            Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, 320);
            int a = b == null ? dev.daysidestation.dayside.shellkit.CoverColor.NONE : accentOf(b);
            main.post(() -> {
                if (isDestroyed() || !url.equals(into.getTag())) return;
                if (b != null) into.setImageBitmap(b);
                applyAccent(a, url);
            });
        });
    }

    private static int accentOf(Bitmap b) {
        Bitmap small = Bitmap.createScaledBitmap(b, 32, 32, true);
        int[] px = new int[32 * 32];
        small.getPixels(px, 0, 32, 0, 0, 32, 32);
        return dev.daysidestation.dayside.shellkit.CoverColor.of(px);
    }

    private boolean accentPainted;

    /** The cover's colour on the page: a gradient from it into the page, the bar over it, the primary's fill. */
    private void applyAccent(int accent, String url) {
        accentUrl = url;
        if (accentPainted && accent == coverAccent) return;
        accentPainted = true;
        coverAccent = accent;
        int top = DetailLook.gradientTop(t.background, accent, t.dark);
        int mid = DetailLook.gradientMiddle(t.background, accent, t.dark);
        page.setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,
                new int[] { top, mid, t.background }));
        if (getActionBar() != null) getActionBar().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(top));
        if (t.dark) getWindow().setStatusBarColor(top);
        View primary = headerBox.findViewWithTag("primary");
        if (primary instanceof ImageButton) tintPrimary((ImageButton) primary);
    }

    /** The primary's fill: the cover's colour, dark and quiet, with a glyph that reads on it. */
    private void tintPrimary(ImageButton b) {
        int fill = video() ? DetailLook.videoPlayFill(t.primary, t.background) : DetailLook.playFill(t.background, coverAccent, t.dark);
        b.setImageTintList(ColorStateList.valueOf(DetailLook.playGlyph(fill)));
        b.setBackground(t.pressable(DaysideTheme.round(fill, dp(28))));
    }

    /** The by-line under a page's name: an album's "Rush · 2007" (RowLine.albumBy), else the row's subtitle. */
    private String byLine() {
        if (MediaKind.isVideo(kind)) return VideoHeader.byLine(kind, subtitle, about, "show".equals(kind) ? childRows() : 0);
        if ("album".equals(MediaKind.normal(kind))) return RowLine.albumBy(subtitle, about);
        if (subtitle.isEmpty() && "book".equals(kind) && about != null) return about.optString("byline", "");
        return subtitle;
    }

    /** An album's by-line opens its artist's page (home's about names the artist's id). */
    private void linkArtist(TextView line) {
        String artistId = about == null ? "" : about.optString("bylineId", "");
        String artist = about == null ? "" : about.optString("byline", "");
        boolean book = "book".equals(kind);
        if (!("album".equals(MediaKind.normal(kind)) || book) || artistId.isEmpty() || artist.isEmpty()) return;
        // It looks like a link (2026-11-27): the artist in ink, the year after it muted, and the "›"
        // at the end of the line ("Rush · 2007 ›"), never between the name and its year.
        String said = line.getText().toString();
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder();
        b.append(artist);
        b.setSpan(new android.text.style.ForegroundColorSpan(t.ink), 0, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (said.startsWith(artist)) b.append(said.substring(artist.length()));
        int arrow = b.length();
        b.append(" ›");
        b.setSpan(new android.text.style.ForegroundColorSpan(t.ink), arrow, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        line.setText(b);
        line.setBackground(t.pressable(null));
        line.setMinHeight(dp(32));
        line.setGravity(Gravity.CENTER_VERTICAL);
        line.setContentDescription((book ? "Open author " : "Open artist ") + artist);
        UiTelemetry.tag(line, "browse.album_artist");
        line.setOnClickListener(v -> {
            action(book ? "go_to_author" : "go_to_artist");
            open(this, "level", "c:" + artistId, book ? "author" : "artist", artist, "", "");
        });
    }

    /** The summary line from the loaded rows; a level still paging (a More row) waits for its whole count. */
    private void refreshCount() {
        if (countLine == null) return;
        int n = 0;
        long total = 0;
        for (JSONObject r : rows) {
            String id = r.optString("id");
            if (id.startsWith("m:")) { if (!"book".equals(kind)) showCount(0, 0); return; }
            if (!id.startsWith("p:") && !"show".equals(kind)) continue;
            n++;
            total += Math.max(0, r.optLong("durationSec", 0));
        }
        showCount(n, total);
    }

    private void showCount(int n, long totalSec) {
        if (countLine == null) return;
        String named = LevelWords.count(ownWords, n);
        if (named == null) named = rowUnits(n);
        String line = named == null ? DetailLook.countLine(countKind(), n, totalSec)
                : totalSec > 0 ? named + " · " + RowLine.spokenLength(totalSec) : named;
        countLine.setText(line.isEmpty() ? "\u00A0" : line);
    }

    /** "412 hymns": the count in the rows' own word for what they are (a songbook's), else null. */
    private String rowUnits(int n) {
        if (n <= 0) return null;
        for (JSONObject r : rows) {
            if (!r.optString("id").startsWith("p:")) continue;
            String one = r.optString("unit", ""), many = r.optString("units", "");
            if (one.isEmpty() || many.isEmpty()) return null;
            return n + RowLine.NB + (n == 1 ? one : many);
        }
        return null;
    }

    /** Book rows shown on an author's page (the facts' count before home gives one). */
    private int childRows() {
        int n = 0;
        for (JSONObject r : rows) if (LetterIndex.content(r)) n++;
        return n;
    }

    private void refreshFacts() {
        View facts = headerBox.findViewWithTag("facts");
        String line = RowLine.facts(kind, about, childRows());
        if (facts instanceof TextView) ((TextView) facts).setText(line.isEmpty() ? "\u00A0" : line);
        else if (!line.isEmpty()) fillHeader();
    }

    /** The one primary action: a 56 dp circle filled with the cover's colour, dark and quiet (DetailLook.playFill). */
    private View primaryButton(MediaKind.Action a, JSONObject cont) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(a == MediaKind.Action.SHUFFLE_ARTIST ? R.drawable.dayside_np_shuffle : R.drawable.dayside_np_play);
        b.setTag("primary");
        tintPrimary(b);
        b.setScaleType(ImageView.ScaleType.CENTER);
        String said;
        Runnable run;
        switch (a) {
            // A book (a scripture book too) resumes where home's queue says: its most recently heard part.
            case RESUME: said = "Resume " + title; run = () -> play(self(), false, title, subtitle, art); break;
            case CONTINUE: {
                String book = cont.optString("id"), bookTitle = cont.optString("title");
                said = "Continue " + bookTitle;
                run = () -> play("c:" + book, false, bookTitle, title, art);
                break;
            }
            case SHUFFLE_ARTIST: said = "Shuffle " + title; run = () -> play(self(), true, title, subtitle, art); break;
            default: said = "Play " + title; run = () -> play(self(), false, title, subtitle, art);
        }
        b.setContentDescription(said);
        b.setTooltipText(said);
        b.setOnClickListener(v -> run.run());
        UiTelemetry.tag(b, "browse.primary");
        return b;
    }

    private ImageButton iconButton(int icon, String said) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        b.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setContentDescription(said);
        b.setTooltipText(said);
        return b;
    }

    /** A secondary action: a 48 dp icon, muted, no fill, with its words for TalkBack and a long-press tooltip. */
    private View secondaryButton(MediaKind.Action a) {
        switch (a) {
            case SHUFFLE: {
                ImageButton b = iconButton(R.drawable.dayside_np_shuffle, "Shuffle " + title);
                b.setOnClickListener(v -> play(self(), true, title, subtitle, art));
                UiTelemetry.tag(b, "browse.shuffle");
                return b;
            }
            case PLAY_ON: {
                ImageButton b = iconButton(R.drawable.dayside_np_cast, "Play on…");
                b.setOnClickListener(v -> playOn(self(), title, subtitle, art));
                UiTelemetry.tag(b, "browse.play_on");
                return b;
            }
            case SHUFFLE_ON: {
                // A show or a season shuffled on a screen: straight to the screen a scoped page plays on, else the
                // screen picker (no This phone: a video is never shuffled here).
                boolean scoped = !onTarget.isEmpty();
                ImageButton b = iconButton(R.drawable.dayside_np_shuffle, scoped ? "Shuffle play on " + onTargetName : "Shuffle play on…");
                b.setOnClickListener(v -> { if (scoped) play(self(), true, title, subtitle, art); else shuffleOn(self(), title, subtitle, art); });
                UiTelemetry.tag(b, "browse.shuffle_on");
                return b;
            }
            case KEEP: {
                JSONObject k = KeepLabels.holding(dev.daysidestation.dayside.shellkit.KeptIndex.read(getFilesDir()), contentIdOf(parent));
                boolean ready = k != null && dev.daysidestation.dayside.shellkit.KeptIndex.ready(k);
                ImageButton b = iconButton(k == null ? R.drawable.dayside_np_download : ready ? R.drawable.dayside_np_kept : R.drawable.dayside_np_downloading,
                        k == null ? "Keep on this phone" : dev.daysidestation.dayside.shellkit.KeptIndex.describeNow(k));
                // Kept is a selected state: the accent; downloading or queued stays muted.
                keepButton = b;
                keptHeld = k;
                if (ready) b.setImageTintList(ColorStateList.valueOf(t.primary));
                b.setOnClickListener(v -> { if (k == null) KeepFlow.start(this, self(), title); else DownloadsActivity.open(this); });
                UiTelemetry.tag(b, "browse.keep");
                return b;
            }
            case SPEED: {
                TextView b = t.text(this, LongForm.speedLabel(bookSpeed()), Type.LABEL, t.inkMuted, true);
                b.setGravity(Gravity.CENTER);
                b.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
                String said = "Speed " + LongForm.speedLabel(bookSpeed());
                b.setContentDescription(said);
                b.setTooltipText(said);
                b.setOnClickListener(this::chooseSpeed);
                UiTelemetry.tag(b, "browse.speed");
                return b;
            }
            case CHAPTERS: {
                // The chapters glyph, never the queue's: a book has no queue verbs (media kinds §8).
                ImageButton b = iconButton(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chapters, "Chapters of " + title);
                b.setOnClickListener(v -> chapters());
                UiTelemetry.tag(b, "browse.chapters");
                return b;
            }
            default:
                return new View(this);
        }
    }

    /** The rarer actions, in ⋮: the item sheet (D17), headed by this page's item. */
    private void overflow(View anchor, List<MediaKind.Action> actions) {
        String portrait = about == null ? "" : about.optString("portrait", "");
        boolean person = MediaKind.aboutPerson(kind);
        String by = person ? RowLine.facts(kind, about, childRows()) : subtitle;
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Browse")
                .item(!portrait.isEmpty() && (person || art.isEmpty()) ? portrait : art, dev.daysidestation.dayside.shellkit.CoverGlyph.of(kind), title, by, "");
        for (MediaKind.Action a : actions) {
            switch (a) {
                case SHUFFLE_ON: {
                    // A show or a numbered season, shuffled on a screen (never on this phone; a course never).
                    boolean scoped = !onTarget.isEmpty();
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_shuffle, scoped ? "Shuffle play on " + onTargetName : "Shuffle play on…",
                            () -> { if (scoped) play(self(), true, title, subtitle, art); else shuffleOn(self(), title, subtitle, art); });
                    break;
                }
                case PLAY_FROM_START: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Play from the start", this::playFromStart); break;
                case MARK_FINISHED:
                    if (video()) {
                        final boolean was = pageWatched();
                        sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, VideoHeader.markWords(was),
                                () -> markFinished(java.util.Collections.singletonList(contentIdOf(parent)), !was, title, false));
                        break;
                    }
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, "Mark finished", () -> markFinished(trackIds(), true, title, true, true)); break;
                case ADD_TO_PLAYLISTS: {
                    boolean staged = new dev.daysidestation.dayside.shellkit.DrivingRadioSettings(this).isStaged(contentIdOf(parent));
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_queue_add, staged ? "In Your playlists" : "Add to Your playlists", this::addToYourPlaylists);
                    break;
                }
                default: break;
            }
        }
        // A person's page: Keep all… (their albums or books as a group, spec §3.11), then a search for them.
        if (person) {
            final String self = parent.startsWith("c:") ? parent : "c:" + contentIdOf(parent);
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, "Keep all…",
                    () -> GroupKeepFlow.start(this, self, kind.startsWith("author") ? "author" : "artist", title));
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search, "Search for " + title, () -> search(this, title, null));
        }
        sheet.show();
    }

    /** "‹ Dante · Thomas More ›": the neighbours a swipe goes to; for TalkBack, Previous and Next buttons. */
    private View neighbourLine() {
        LinearLayout line = new LinearLayout(this);
        line.setGravity(Gravity.CENTER_VERTICAL);
        line.setPadding(0, dp(8), 0, 0);
        Neighbours.Entry p = neighbours.at(-1), n = neighbours.at(1);
        TextView prev = t.text(this, p == null ? MediaKind.edgeWord(kind, true) : "‹ " + p.title, Type.LABEL, t.inkMuted, false);
        prev.setMaxLines(1);
        prev.setEllipsize(TextUtils.TruncateAt.END);
        prev.setMinHeight(dp(36));
        prev.setGravity(Gravity.CENTER_VERTICAL);
        prev.setContentDescription(p == null ? MediaKind.edgeWord(kind, true) : "Previous: " + p.title);
        if (p != null) { prev.setBackground(t.pressable(null)); prev.setOnClickListener(v -> page(-1)); }
        TextView next = t.text(this, n == null ? MediaKind.edgeWord(kind, false) : n.title + " ›", Type.LABEL, t.inkMuted, false);
        next.setMaxLines(1);
        next.setEllipsize(TextUtils.TruncateAt.END);
        next.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        next.setMinHeight(dp(36));
        next.setContentDescription(n == null ? MediaKind.edgeWord(kind, false) : "Next: " + n.title);
        if (n != null) { next.setBackground(t.pressable(null)); next.setOnClickListener(v -> page(1)); }
        line.addView(prev, new LinearLayout.LayoutParams(0, -2, 1));
        line.addView(next, new LinearLayout.LayoutParams(0, -2, 1));
        return line;
    }

    /** Chapters: Now playing's chapter list; the book resumes first when it is not the one playing. */
    private void chapters() {
        dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry e = dev.daysidestation.dayside.shellkit.NowPlayingNote.current();
        boolean thisBook = false;
        if (e != null && "local".equals(e.target)) for (JSONObject r : rows) if (e.title.equalsIgnoreCase(r.optString("title"))) thisBook = true;
        action("chapters");
        if (thisBook) {
            startActivity(new Intent(this, NowPlayingActivity.class).putExtra(NowPlayingActivity.EXTRA_TARGET, NowPlayingActivity.LOCAL)
                    .putExtra(NowPlayingActivity.EXTRA_STAGE, "chapters").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP));
            return;
        }
        play(self(), false, title, subtitle, art, "chapters", -1);
    }

    /** Play from the start: the first part at 0, whatever place the book has. */
    private void playFromStart() {
        // A film or an episode: itself, from 0 (the explicit position makes home start it over).
        if (videoLeafPage()) { play(self(), false, title, subtitle, art, null, 0); return; }
        String first = null;
        for (JSONObject r : rows) if (r.optString("id").startsWith("p:")) { first = r.optString("id"); break; }
        if (first == null) { QueueSnackbar.show(this, "Open the book's parts first", null); return; }
        play(first, false, title, subtitle, art, null, 0);
    }

    // ── the person's header ─────────────────────────────────────────────────

    /** An author's, speaker's or artist's facts, summary and books (About), from the last answer at once. */
    private void loadAbout() {
        final String cid = contentIdOf(parent);
        final String key = "about|" + cid;
        String cached = prefs().getString(key, "");
        if (!cached.isEmpty()) {
            try {
                about = new JSONObject(cached);
                // An answer cached before home's about stopped guessing watch state carries a false one: the row's word stands in.
                if (video()) { about.remove("watched"); about.remove("resumeSec"); }
                adoptName(about); fillHeader(); redrawRows();
                learnOnlySeason(about);
            }
            catch (Exception ignored) { }
        }
        final boolean books = MediaKind.hasBooks(kind);
        io.execute(() -> {
            JSONObject got = null;
            try { got = new JSONObject(video() ? media.aboutVideo(cid, WAIT_MS) : media.about(cid, books, WAIT_MS)).optJSONObject("about"); }
            catch (Exception unreachable) { Log.w(TAG, "about failed: " + unreachable.getClass().getSimpleName()); }
            JSONObject a = got;
            main.post(() -> {
                if (isFinishing() || !cid.equals(contentIdOf(parent))) return;
                boolean first = !aboutAnswered;
                aboutAnswered = true;
                // No answer: the places kept for it close (the header is drawn without them).
                if (a == null) { if (first && about == null) fillHeader(); return; }
                if (a.toString().equals(cached)) return;
                prefs().edit().putString(key, a.toString()).apply();
                about = a;
                adoptName(a);
                fillHeader();
                // Book rows now know their year and progress: redrawn in place.
                redrawRows();
                learnOnlySeason(a);
            });
        });
    }

    /**
     * A season page opened without its show's word (a Continue card, a link): when the show has this one
     * season (OneSeason), the page stands for it as from every other route, titled by the show with the show's
     * art (phone 387: Continue watching opened "Season 1"). Asked once, from the kept pair or the show's about.
     */
    private boolean seasonAsked, noShowLogged;
    /** The show this season stands for, as kept (OneSeason.OF_KEY): its about holds the description fallback. */
    private String keptShowId = "";
    /**
     * A season page that may stand for its show but has not learned it yet: its title is held (drawn invisible,
     * its place kept) until it is learned or ruled out, at most TITLE_HOLD_MS, so "Season 1" never shows and
     * then turns into the show's name.
     */
    private boolean titleHeld;
    private static final long TITLE_HOLD_MS = 700;

    /** Before the first draw: a season page whose show is kept is titled by it at once; else its title is held. */
    private void knownShow() {
        if (!"level".equals(mode) || !"season".equals(kind) || parent == null) return;
        JSONObject known = OneSeason.keptShow(prefs().getString(OneSeason.OF_KEY + parent, null), System.currentTimeMillis());
        if (known != null) {
            keptShowId = known.optString("showId", "");
            if (onlySeason) return;
            onlySeason = true;
            if (seasonOwnTitle.isEmpty()) seasonOwnTitle = title;
            title = known.optString("show").trim();
            subtitle = "";
            String a = known.optString("art", "");
            if (!a.isEmpty()) art = a;
            Log.i(TAG, "browse.one-season known season=" + parent);
            return;
        }
        // Opened from its show's page (a list of seasons): it does not stand for the show, nothing to hold.
        if (onlySeason || getIntent().hasExtra(EXTRA_FROM_PAGE)) return;
        titleHeld = true;
        main.postDelayed(() -> releaseTitle("timeout"), TITLE_HOLD_MS);
    }

    /** The held title shows (its words settled, or the hold ran out). */
    private void releaseTitle(String why) {
        if (!titleHeld || isFinishing()) return;
        titleHeld = false;
        Log.i(TAG, "browse.title-held released " + why);
        fillHeader();
    }
    private void learnOnlySeason(JSONObject a) {
        if (onlySeason || seasonAsked || a == null || !"season".equals(kind) || !video() || !detail()) return;
        final String showId = a.optString("showId", ""), show = a.optString("show", "").trim();
        if (showId.isEmpty() || show.isEmpty() || parent == null) {
            // Not asked yet: an about cached before it named the show says nothing; the fresh one may (phone 388).
            if (!noShowLogged) { noShowLogged = true; oneSeasonEvent(showId, -1, false, "no-show"); }
            // Home's own answer named no show: nothing more will come, the title shows as it is.
            if (aboutAnswered) releaseTitle("no-show");
            return;
        }
        seasonAsked = true;
        final String showPage = ShowContext.page(showId);
        final String kept = OneSeason.kept(prefs().getString(OneSeason.KEY + showPage, null), System.currentTimeMillis());
        final String page = parent;
        final String cachedShow = prefs().getString("about|" + showId, "");
        io.execute(() -> {
            JSONObject showAbout = null;
            try { showAbout = cachedShow.isEmpty() ? null : new JSONObject(cachedShow); } catch (Exception ignored) { }
            if (showAbout == null || !showAbout.has("seasons")) {
                try { showAbout = new JSONObject(media.aboutVideo(showId, WAIT_MS)).optJSONObject("about"); }
                catch (Exception unreachable) { Log.w(TAG, "show about failed: " + unreachable.getClass().getSimpleName()); }
            }
            JSONObject sa = showAbout;
            int seasons = sa == null ? 0 : sa.optInt("seasons", 0);
            main.post(() -> {
                if (isFinishing() || onlySeason || !page.equals(parent)) return;
                boolean stands = OneSeason.standsForShow(page, kept, seasons);
                oneSeasonEvent(showId, seasons, stands, page.equals(kept) ? "kept" : "show-about");
                if (sa != null) prefs().edit().putString("about|" + showId, sa.toString()).apply();
                keptShowId = showId;
                if (!stands) { if (titleHeld) releaseTitle("not-one"); else fillHeader(); return; }
                prefs().edit().putString(OneSeason.KEY + showPage, OneSeason.keep(page, System.currentTimeMillis())).apply();
                onlySeason = true;
                if (seasonOwnTitle.isEmpty()) seasonOwnTitle = title;
                title = show;
                subtitle = "";
                art = OneSeason.showArt(sa, art);
                prefs().edit().putString(OneSeason.OF_KEY + page, OneSeason.keepShow(show, showId, art, System.currentTimeMillis())).apply();
                titleHeld = false;
                setTitle(title);
                if (barTitle != null) barTitle.setText(title);
                Log.i(TAG, "browse.one-season learned season=" + page + " show=" + showPage);
                fillHeader();
                seasonButton();
            });
        });
    }

    /** browse.one-season {showId, seasons, retitled, from}: a season page's look at whether it stands for its show. */
    private void oneSeasonEvent(String showId, int seasons, boolean retitled, String from) {
        try {
            UiTelemetry.event("Browse", "browse.one-season", new JSONObject().put("season", nz(parent)).put("showId", nz(showId))
                    .put("seasons", seasons).put("retitled", retitled).put("from", from));
        } catch (org.json.JSONException ignored) { }
    }

    /**
     * The page's description: its own, else for a season its show's (ItemPage.summary), read from the show's
     * about as kept for the one-season check ("about|" + showId): no request of its own.
     */
    private String pageSummary() {
        if (!"season".equals(kind) || !video()) return about == null ? "" : about.optString("summary", "").trim();
        String showId = about == null ? "" : about.optString("showId", "");
        if (showId.isEmpty()) showId = keptShowId;
        JSONObject show = null;
        if (!showId.isEmpty()) {
            String kept = prefs().getString("about|" + showId, "");
            if (!kept.isEmpty()) try { show = new JSONObject(kept); } catch (org.json.JSONException ignored) { }
        }
        return ItemPage.summary(about, show);
    }

    /** A page with no name yet (opened by a link) takes the item's own title, by-line and cover. */
    private void adoptName(JSONObject a) {
        if (a == null || !title.isEmpty()) return;
        String named = a.optString("title", "");
        if (named.isEmpty()) return;
        title = named;
        if (subtitle.isEmpty()) subtitle = a.optString("byline", "");
        if (art.isEmpty()) art = a.optString("portrait", "").isEmpty() ? a.optString("art", "") : a.optString("portrait", "");
        setTitle(title);
        if (barTitle != null) barTitle.setText(title);
        Log.i(TAG, "browse named from info " + contentIdOf(parent));
    }

    /** The rows again, in place: only those whose line changed (a book's progress) are drawn anew. */
    private void redrawRows() {
        if (rows.isEmpty()) return;
        if (keyed.isEmpty()) results.removeAllViews();
        keyed.show(new ArrayList<>(rows));
        rowViews.clear();
        rowViews.addAll(keyed.views());
    }

    private String bookSignature(JSONObject row) {
        JSONObject b = bookOf(row);
        return b == null ? "" : b.toString();
    }

    private JSONObject bookOf(JSONObject row) {
        JSONObject books = about == null ? null : about.optJSONObject("books");
        return books == null ? null : books.optJSONObject(contentIdOf(row.optString("id")));
    }

    // ── neighbours ──────────────────────────────────────────────────────────

    /** The artist's albums are being asked (loadNeighboursFrom): the neighbours line's place is held. */
    private boolean neighboursPending;

    private void loadNeighboursFrom(String pagesIn) {
        final String at = parent;
        neighboursPending = true;
        fillHeader();
        prefetchIo.execute(() -> {
            JSONArray items = null;
            try { items = new JSONObject(media.browse(pagesIn, 0, 50, WAIT_MS)).optJSONArray("items"); } catch (Exception none) { }
            List<JSONObject> list = new ArrayList<>();
            for (int i = 0; items != null && i < items.length(); i++) list.add(items.optJSONObject(i));
            Neighbours n = Neighbours.fromRows(list, at, kind);
            main.post(() -> {
                // A stale answer, for a page this one has since left, changes nothing here.
                if (isFinishing() || isDestroyed() || !at.equals(parent)) return;
                // Answered either way: the held place goes (a failed fetch, or an artist with
                // one album, leaves no blank block above the list).
                neighboursPending = false;
                if (n.pages()) neighbours = n;
                fillHeader();
                if (n.pages()) prefetchNeighbours();
            });
        });
    }

    /** Both neighbours' pages (and covers), fetched as this one opens: a swipe lands on a drawn page. */
    private void prefetchNeighbours() {
        if (!neighbours.pages()) return;
        // The queue preloader's rules (Preloader): nothing with no network; the page and its cover
        // but not its rows' covers when the data saver or low storage holds the preload to covers.
        Preloader rules = Preloader.get(this);
        if (!rules.neighboursAllowed()) return;
        final boolean rows = rules.neighbourRowsAllowed();
        for (int d : new int[] { 1, -1 }) {
            Neighbours.Entry e = neighbours.at(d);
            if (e == null) continue;
            String key = cacheKeyOf("level", e.id);
            prefetchIo.execute(() -> {
                try {
                    if (!e.art.isEmpty()) dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(e.art, 320);
                    if (MediaKind.listsRows(e.kind) && prefs().getString(key, "").isEmpty()) {
                        JSONObject a = new JSONObject(media.browse(browseId(e.kind, e.id), 0, 50, WAIT_MS));
                        if (a.optBoolean("ok") && !a.optBoolean("offline")) {
                            JSONArray items = a.optJSONArray("items");
                            prefs().edit().putString(key, items.toString()).apply();
                            // The first rows' covers too: the page lands drawn.
                            for (int i = 0; rows && i < items.length() && i < 8; i++) {
                                String u = items.optJSONObject(i) == null ? "" : items.optJSONObject(i).optString("artUrl", "");
                                if (!u.isEmpty()) dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(u, 144);
                            }
                        }
                    }
                    if (MediaKind.aboutPerson(e.kind) && prefs().getString("about|" + contentIdOf(e.id), "").isEmpty()) {
                        JSONObject a = new JSONObject(media.about(contentIdOf(e.id), MediaKind.hasBooks(e.kind), WAIT_MS)).optJSONObject("about");
                        if (a != null) prefs().edit().putString("about|" + contentIdOf(e.id), a.toString()).apply();
                    }
                } catch (Exception notNow) { /* the page fills in place when it is shown */ }
            });
        }
    }

    /** A swipe: the neighbour {@code direction} away, drawn in place from what is known; at an edge, a pull and its word. */
    private void page(int direction) {
        Neighbours.Entry to = neighbours.at(direction);
        try { UiTelemetry.event("Browse", "browse.swipe", new JSONObject().put("kind", kind).put("direction", direction > 0 ? "next" : "previous").put("edge", to == null)); }
        catch (Exception ignored) { }
        if (to == null) {
            // The edge: a rubber-band pull and "First book" / "Last book", never a dead swipe.
            float pull = dp(28) * (direction > 0 ? -1 : 1);
            column.animate().translationX(pull).setDuration(90).withEndAction(() -> column.animate().translationX(0).setDuration(160).start()).start();
            // The bounce says it; a screen reader hears the word.
            scroller.announceForAccessibility(MediaKind.edgeWord(kind, direction < 0));
            return;
        }
        float w = scroller.getWidth();
        column.animate().translationX(direction > 0 ? -w : w).alpha(0f).setDuration(140).withEndAction(() -> {
            neighbours.move(direction);
            parent = to.id;
            kind = MediaKind.normal(to.kind);
            title = to.title;
            subtitle = to.subtitle;
            art = to.art;
            ++generation;
            buildPage();
            startLevel();
            scroller.scrollTo(0, 0);
            column.setTranslationX(direction > 0 ? w : -w);
            column.animate().translationX(0).alpha(1f).setDuration(160).start();
            scroller.announceForAccessibility(title);
        }).start();
    }

    // ── rows ────────────────────────────────────────────────────────────────

    /** @param searchGroup the search group the row is in, or null on a level */
    private View row(JSONObject n, String searchGroup) {
        // A season's episodes: the episode page's rows ("11. Title", the still filling its slot, the place along it).
        if (n.optBoolean("video") && "season".equals(kind) && "episode".equals(n.optString("kind")) && n.optString("id").startsWith("p:")) {
            View r = mediaRow(n, seasonFocus.equals(n.optString("id")), dp(ListItem.FLAT_INSET_DP + ItemPage.insetDp(WindowClass.of(this).marginDp())), true, false, true);
            r.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
            return r;
        }
        // A show's seasons: the same row, the season's poster at its own shape.
        if (n.optBoolean("video") && "show".equals(kind) && "season".equals(n.optString("kind")) && !n.optString("id").startsWith("m:")) {
            View r = mediaRow(n, seasonFocus.equals(n.optString("id")), dp(ListItem.FLAT_INSET_DP + ItemPage.insetDp(WindowClass.of(this).marginDp())), true, true, true);
            r.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
            return r;
        }
        if (n.optBoolean("video") && !n.optString("id").startsWith("m:")) return videoRow(n);
        if ("section".equals(n.optString("kind"))) return sectionHeading(n);
        if (searchGroup == null && textBook() && (n.optString("id").startsWith("p:") || n.optBoolean("unavailable"))) return chapterCell(n);
        if (searchGroup == null && songbook() && n.optInt("number", 0) > 0) {
            // A song's number is its hymn number, not its place in the list (a songbook may skip numbers).
            return compactRow(n, n.optInt("number"), kind, textPage() ? MediaKind.textRowMenu(n.optString("kind", "")) : MediaKind.rowMenu(kind));
        }
        final String id = n.optString("id");
        // A search row of scripture, a talk, a hymn or a poem: its own title ("Alma 32:21") and line (spec 10.2).
        final boolean searchText = searchGroup != null && !n.optString("textKind", "").isEmpty();
        final String name = searchText ? TextRows.title(n) : n.optString("title", "Untitled");
        final String sub = n.optString("subtitle", "");
        final String cover = n.optString("artUrl", "");
        final boolean browsable = n.optBoolean("browsable", id.startsWith("c:") || id.startsWith("s:") || id.startsWith("a:") || id.startsWith("m:"));
        final boolean playable = n.optBoolean("playable", id.startsWith("p:"));
        final String rowKind = MediaKind.normal(n.optString("kind", ""));
        final String pageKind = searchGroup != null || !"level".equals(mode) ? "" : kind;
        // A row of the text library (a talk, a poem): home's line ("Elder Gary E. Stevenson · 13 min") and its progress.
        final boolean textRow = searchGroup == null && textPage() && !n.optString("textKind", "").isEmpty();
        List<MediaKind.RowAction> menu = searchGroup != null ? MediaKind.searchRowMenu(rowKind, n.optString("textKind", ""))
                : textRow ? MediaKind.textRowMenu(rowKind) : MediaKind.rowMenu(pageKind);
        // An album's tracks, a book's parts, a series' lectures: one compact numbered line each
        // (2026-11-27), no cover again on every row (a compilation's own art too).
        int part = playable && !browsable && ((!textRow && isPartPage(pageKind)) || (searchGroup == null && oneCoverPage())) ? RowLine.partNumber(rows, id) : 0;
        if (part > 0) return compactRow(n, part, pageKind, menu);
        String pageArtist = pageArtist();
        final String line = id.startsWith("m:") ? "" : searchText ? TextRows.line(n) : textRow ? sub
                : searchGroup != null ? RowLine.of(pageKind, n, pageArtist, bookOf(n)) : RowLine.shown(RowLine.of(pageKind, n, pageArtist, bookOf(n)), title, subtitle, sameLine);
        boolean playing = isPlayingRow(n);
        if (searchGroup == null && LevelShape.grid(shape)) {
            String more = id.startsWith("m:") ? n.optString("title", "More") : null;
            View cell = more != null ? moreCell(more) : levelCell(n, name, line, cover, dev.daysidestation.dayside.shellkit.CoverGlyph.of(browsable
                    ? (MediaKind.hasBooks(pageKind) ? "book" : rowKindOf(n)) : MediaKind.spoken(pageKind) ? "book" : "track"), playing, false);
            cell.setTag(R.id.dayside_browse_row_id, id);
            if (playable && !browsable) attachMenu(cell, menu, n);
            MediaKind.Tap cellTap = id.startsWith("m:") ? MediaKind.Tap.OPEN : MediaKind.rowTap(pageKind, browsable, playable);
            cell.setOnClickListener(v -> {
                if (id.startsWith("m:")) { loadMore(n); return; }
                if (cellTap == MediaKind.Tap.OPEN) {
                    UiTelemetry.tag(cell, "browse.open");
                    openDetail(n, rowKindOf(n), null);
                } else if (cellTap == MediaKind.Tap.PLAY_FROM_HERE) {
                    play(id, false, name, sub, cover, null, -1, MediaKind.spoken(kind) || MediaKind.spoken(rowKind), n.optString("textKind", ""));
                }
            });
            UiTelemetry.tag(cell, browsable ? "browse.row" : "browse.track");
            cell.setContentDescription(more != null ? more : name + (line.isEmpty() ? "" : ", " + line) + (playing ? ", playing" : ""));
            return cell;
        }
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setClipToOutline(true);
        // A text search row without art: its kind's glyph (book, hymnal, person), never a music note.
        dev.daysidestation.dayside.shellkit.CoverGlyph.behind(img, t, dev.daysidestation.dayside.shellkit.CoverGlyph.of(searchText ? TextRows.glyph(n) : browsable
                ? (MediaKind.hasBooks(pageKind) ? "book" : rowKind.isEmpty() ? MediaKind.childKind(pageKind, id) : rowKind)
                : MediaKind.spoken(pageKind) ? "book" : "track"), dp(ROW_COVER_DP), dp(Space.S));
        loadCover(img, cover, 144);
        // A list item ROW_DP tall whatever it says: with no second line its name is centred on the cover.
        ListItem row = new ListItem(this, t).leading(img, ROW_COVER_DP).headline(id.startsWith("m:") ? "More" : name);
        if (!line.isEmpty()) row.supporting(searchText && TextRows.byWords(n) ? matchedInk(line, shownQuery) : line, 1);
        double heard = n.optDouble("progress", 0);
        if (textRow && heard > 0 && !Double.isNaN(heard)) {
            // A thin bar under the words once a talk or poem is begun (readalong spec 8.2).
            android.widget.ProgressBar bar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            bar.setMax(1000);
            bar.setProgress((int) Math.round(Math.min(1.0, heard) * 1000));
            bar.setProgressTintList(ColorStateList.valueOf(t.primary));
            bar.setProgressBackgroundTintList(ColorStateList.valueOf(t.track));
            row.below(bar, Math.max(2, dp(2)), Space.XS);
        }
        // One list-title style: regular weight; bold only for the row that is playing.
        t.style(row.headlineView(), Type.BODY, t.ink, playing && !id.startsWith("m:"));
        row.setTag(R.id.dayside_browse_row_id, id);
        // A playable row's menu is its long-press (and TalkBack's "More options"): no ⋮ (2026-11-27).
        if (playable && !browsable) attachMenu(row, menu, n);
        MediaKind.Tap tap = id.startsWith("m:") ? MediaKind.Tap.OPEN : MediaKind.rowTap(pageKind, browsable, playable);
        row.setOnClickListener(v -> {
            if (id.startsWith("m:")) { loadMore(n); return; }
            if (tap == MediaKind.Tap.OPEN) {
                String k = rowKindOf(n);
                UiTelemetry.tag(row, "browse.open");
                openDetail(n, k, searchGroup);
            } else if (tap == MediaKind.Tap.PLAY_FROM_HERE) {
                if (searchText) playText(n, -1, TextRows.startBlock(n));
                else play(id, false, name, sub, cover, null, -1, MediaKind.spoken(kind) || MediaKind.spoken(rowKind), n.optString("textKind", ""));
            }
        });
        UiTelemetry.tag(row, browsable ? "browse.row" : "browse.track");
        row.describe(name + (line.isEmpty() ? "" : ", " + line) + (playing ? ", playing" : ""));
        if (textBook() && id.startsWith("m:")) {
            // The book's More row spans the grid of chapter cells.
            AdaptiveGrid.LayoutParams wide = new AdaptiveGrid.LayoutParams(true);
            wide.height = dp(ROW_DP);
            row.setLayoutParams(wide);
            return row;
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(ROW_DP));
        row.setLayoutParams(lp);
        return row;
    }

    /**
     * An album's track or a book's part on one line, about 48 dp (2026-11-27): a muted number
     * in a fixed column (the playing glyph in its place for the row that plays), the title in
     * the list style, the length flush right in tabular figures. A tap plays from it; a
     * long-press opens its sheet, whose header says what the second line used to (a
     * compilation's own artist, a part's place).
     */
    private View compactRow(JSONObject n, int number, String pageKind, List<MediaKind.RowAction> menu) {
        final String id = n.optString("id");
        final String name = n.optString("title", "Untitled");
        final String sub = n.optString("subtitle", "");
        final String cover = n.optString("artUrl", "");
        final long seconds = n.optLong("durationSec", 0);
        boolean playing = isPlayingRow(n);
        // The number (or the playing glyph in its place) in a fixed 32 dp column.
        View lead;
        if (playing) {
            ImageView glyph = new ImageView(this);
            glyph.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play);
            glyph.setImageTintList(ColorStateList.valueOf(t.primary));
            glyph.setScaleType(ImageView.ScaleType.FIT_END);
            lead = glyph;
        } else {
            TextView num = t.text(this, String.valueOf(number), Type.LABEL, t.inkMuted, false);
            num.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
            num.setFontFeatureSettings("tnum");
            lead = num;
        }
        ListItem row = new ListItem(this, t).leading(lead, 32).headline(name);
        lead.getLayoutParams().height = playing ? dp(18) : -2;
        t.style(row.headlineView(), Type.BODY, t.ink, playing);
        // A hymn's length is home's words ("4 min"), as the row reads "5 · High on the Mountain Top · 4 min".
        final boolean hymn = songbook() && n.optInt("number", 0) > 0;
        // The text library's hymn length is home's words ("4 min"); a singalong song's is its own.
        TextView length = t.text(this, hymn && textPage() ? sub : DetailLook.rowLength(pageKind, seconds), Type.LABEL, t.inkMuted, false);
        length.setFontFeatureSettings("tnum");
        row.trailing(length);
        row.setTag(R.id.dayside_browse_row_id, id);
        // A dense list: one line, 48 dp (DetailLook.COMPACT_ROW_DP), not M3's 56.
        row.setMinimumHeight(dp(DetailLook.COMPACT_ROW_DP));
        row.setPaddingRelative(row.getPaddingStart(), 0, row.getPaddingEnd(), 0);
        row.setOnClickListener(v -> play(id, false, name, sub, cover, null, -1, MediaKind.spoken(kind), n.optString("textKind", "")));
        attachMenu(row, menu, n);
        UiTelemetry.tag(row, "browse.track");
        row.describe((hymn ? "Hymn " + number + ", " + name + (sub.isEmpty() ? "" : ", " + sub) : DetailLook.rowSpoken(pageKind, number, name, seconds))
                + (playing ? ", playing" : ""));
        row.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
        return row;
    }

    /**
     * A browse level's row as a grid cell (LevelShape). Posters and covers: the art (2:3 or square, rounded,
     * centre-cropped; the kind's glyph until it loads), the title in up to two lines and the row's line under it,
     * a watched film's check as a small badge on the poster's corner. Text: the title on one line and the line
     * under it when there is one, no cover. The row's tap, menu, TalkBack words and tags are the caller's.
     */
    private View levelCell(JSONObject n, String name, String line, String cover, dev.daysidestation.dayside.shellkit.CoverGlyph.Kind glyph,
                           boolean playing, boolean watched) {
        LinearLayout cell = new LinearLayout(this);
        cell.setOrientation(LinearLayout.VERTICAL);
        cell.setTag(R.id.dayside_browse_row_id, n.optString("id"));
        final float corner = t.radius(Radius.SMALL);
        if (shape == LevelShape.Shape.TEXT) {
            cell.setGravity(Gravity.CENTER_VERTICAL);
            cell.setMinimumHeight(dp(LevelShape.TEXT_MIN_HEIGHT_DP));
            cell.setPadding(0, dp(Space.XS), 0, dp(Space.XS));
            TextView title = t.text(this, name, Type.BODY, t.ink, playing);
            title.setSingleLine(true);
            title.setEllipsize(TextUtils.TruncateAt.END);
            cell.addView(title);
            if (!line.isEmpty()) {
                TextView under = t.text(this, line, Type.CAPTION, t.inkMuted, false);
                under.setSingleLine(true);
                under.setEllipsize(TextUtils.TruncateAt.END);
                cell.addView(under);
            }
            cell.setBackground(t.pressable(null));
        } else {
            LibraryViews.Ratio frame = new LibraryViews.Ratio(this, LevelShape.artRatio(shape));
            frame.setClipToOutline(true);
            frame.setOutlineProvider(new android.view.ViewOutlineProvider() {
                @Override public void getOutline(View v, android.graphics.Outline o) { o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), corner); }
            });
            ImageView img = new ImageView(this);
            img.setScaleType(ImageView.ScaleType.CENTER_CROP);
            dev.daysidestation.dayside.shellkit.CoverGlyph.behind(img, t, glyph, dp(LevelShape.ART_MIN_DP), corner);
            frame.addView(img, new android.widget.FrameLayout.LayoutParams(-1, -1));
            loadCover(img, cover, 360);
            if (watched) {
                ImageView check = new ImageView(this);
                check.setImageResource(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check);
                check.setImageTintList(ColorStateList.valueOf(t.onPrimary));
                check.setBackground(DaysideTheme.round(t.primary, dp(11)));
                check.setPadding(dp(3), dp(3), dp(3), dp(3));
                android.widget.FrameLayout.LayoutParams at = new android.widget.FrameLayout.LayoutParams(dp(22), dp(22), Gravity.TOP | Gravity.END);
                at.setMargins(0, dp(4), dp(4), 0);
                frame.addView(check, at);
            }
            cell.addView(frame, new LinearLayout.LayoutParams(-1, -2));
            TextView title = t.text(this, name, Type.LABEL, t.ink, playing);
            title.setMaxLines(2);
            title.setEllipsize(TextUtils.TruncateAt.END);
            title.setPadding(0, dp(LibraryTiles.TEXT_GAP_DP), 0, 0);
            cell.addView(title);
            if (!line.isEmpty()) {
                TextView under = t.text(this, line, Type.CAPTION, t.inkMuted, false);
                under.setSingleLine(true);
                under.setEllipsize(TextUtils.TruncateAt.END);
                cell.addView(under);
            }
            // The ripple and the long-press tint keep to the art's rounded shape.
            cell.setForeground(t.pressable(DaysideTheme.round(0x00000000, corner)));
        }
        for (int i = 0; i < cell.getChildCount(); i++) cell.getChildAt(i).setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        cell.setLayoutParams(new AdaptiveGrid.LayoutParams(false));
        return cell;
    }

    /** A grid level's More row: the words across the whole width, a touch target tall. */
    private View moreCell(String words) {
        TextView more = t.text(this, words, Type.LABEL, t.ink, true);
        more.setGravity(Gravity.CENTER);
        more.setMinHeight(dp(48));
        more.setBackground(t.pressable(DaysideTheme.round(0x00000000, t.radius(Radius.SMALL))));
        more.setLayoutParams(new AdaptiveGrid.LayoutParams(true));
        return more;
    }

    // ── the text library (readalong spec 8.2) ───────────────────────────────

    /** The page kind a count line is said in: a text page counts its chapters, talks, poems or hymns. */
    private String countKind() {
        if (!textPage()) return kind;
        for (JSONObject r : rows) {
            if (!r.optString("id").startsWith("p:")) continue;
            String tk = r.optString("textKind", "");
            return "scripture".equals(tk) ? "chapter" : tk.isEmpty() ? kind : tk;
        }
        return kind;
    }

    /** A level that asks its next page as its More row nears the screen: a text level, and a browse level drawn as a grid. */
    private boolean pagesItself() { return textPage() || songbook() || (browseLevel() && LevelShape.grid(shape)); }

    /** The next page once the More row is within two screens of being shown (spec 8.2: a level of 176 chapters is one grid). */
    private void nextPageIfNear() {
        if (isFinishing() || !pagesItself() || rows.isEmpty()) return;
        JSONObject last = rows.get(rows.size() - 1);
        String id = last.optString("id");
        if (!id.startsWith("m:")) return;
        for (int c = results.getChildCount() - 1; c >= 0; c--) {
            View v = results.getChildAt(c);
            if (!id.equals(v.getTag(R.id.dayside_browse_row_id))) continue;
            // Not laid out yet: the grid's next layout asks again (a row at 0 would read as on screen).
            if (v.getHeight() == 0) return;
            int top = results.getTop() + v.getTop();
            if (top < scroller.getScrollY() + 2 * scroller.getHeight()) loadMore(last);
            return;
        }
    }

    /** The scripture book header as last drawn (Resume or Play, and its chapters line). */
    private String textHeaderShown = "";
    /** The payload's summary of the whole text level ({total, totalDurationSec, started}), or null. */
    private JSONObject textLevel;

    /** A scripture book's header follows its rows: Resume once a chapter is begun, and "22 chapters · 3 h 10 min". */
    private void refreshTextHeader() {
        String now = ChapterGrid.started(textLevel, rows) + "|" + ChapterGrid.headerLine(textLevel, rows);
        if (now.equals(textHeaderShown)) return;
        textHeaderShown = now;
        fillHeader();
    }

    /** A heading in a list (the library's Read along, a conference session): the whole row, not a tap. */
    private View sectionHeading(JSONObject n) {
        TextView h = t.text(this, n.optString("title", ""), Type.TITLE, t.ink, true);
        h.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(Space.L), dp(ListItem.FLAT_INSET_DP), dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        h.setTag(R.id.dayside_browse_row_id, n.optString("id"));
        h.setLayoutParams(new AdaptiveGrid.LayoutParams(true));
        return h;
    }

    /**
     * One chapter of a scripture book: its number in a 56 dp cell, filled with the accent once
     * heard, ringed while in progress (ChapterGrid). A tap plays from it with the rest of the
     * book queued after it (its id is p:&lt;chapter&gt;|&lt;book&gt;, plan P11).
     */
    private View chapterCell(JSONObject n) {
        final String id = n.optString("id");
        final String name = n.optString("title", title);
        final int number = ChapterGrid.number(n, Math.max(0, RowLine.partNumber(rows, id) - 1));
        final ChapterGrid.State state = ChapterGrid.cellState(n.optDouble("progress", 0));
        boolean playing = isPlayingRow(n);
        boolean finished = state == ChapterGrid.State.FINISHED;
        TextView cell = t.text(this, String.valueOf(number), Type.BODY, finished ? t.onPrimary : t.ink, finished || playing);
        cell.setGravity(Gravity.CENTER);
        cell.setFontFeatureSettings("tnum");
        android.graphics.drawable.GradientDrawable face = DaysideTheme.round(finished ? t.primary : state == ChapterGrid.State.STARTED ? 0x00000000 : t.surface, dp(12));
        if (state == ChapterGrid.State.STARTED) face.setStroke(dp(2), t.primary);
        else if (playing) face.setStroke(dp(2), t.ink);
        cell.setBackground(t.pressable(face));
        cell.setTag(R.id.dayside_browse_row_id, id);
        cell.setContentDescription(ChapterGrid.spoken(number, state) + (playing ? ", playing" : ""));
        if (n.optBoolean("unavailable")) {
            // Not in the edition shown (spec 2026-12-15): its number keeps its place, dimmed, and does nothing.
            cell.setBackground(DaysideTheme.round(0x00000000, dp(12)));
            cell.setTextColor(t.inkMuted);
            cell.setAlpha(0.45f);
            cell.setContentDescription(number + ", not in this edition");
            cell.setLayoutParams(new LinearLayout.LayoutParams(-1, dp(ChapterGrid.CELL_DP)));
            return cell;
        }
        cell.setOnClickListener(v -> play(id, false, name, title, art, null, -1, true, n.optString("textKind", "scripture")));
        UiTelemetry.tag(cell, "browse.chapter");
        cell.setLayoutParams(new LinearLayout.LayoutParams(-1, dp(ChapterGrid.CELL_DP)));
        return cell;
    }

    // ── a shelf's panels (ShelfPanels, owner 2026-12-15) ─────────────────────

    /** The shelf this level is or is a panel of ("c:shelf:movies"), or null. */
    private String shelfRoot;
    /** The shelf's tabs as drawn (null: none). */
    private JSONArray panels;
    private android.widget.HorizontalScrollView panelTabs;
    private LinearLayout panelStrip;
    private View panelRule;
    private String panelsDrawn = "";

    private boolean panelsShown() { return panels != null && "level".equals(mode) && !detail(); }

    /** The shelf's tabs home gave last time, drawn with the page so the list never moves when the answer comes. */
    private JSONArray keptTabs() {
        try {
            String kept = prefs().getString(ShelfPanels.tabsKey(shelfRoot), "");
            return kept.isEmpty() ? null : new JSONArray(kept);
        } catch (org.json.JSONException unreadable) {
            return null;
        }
    }

    /** The tab row: each panel's title and count, the shown one in ink over an accent line; none when home gives none. */
    private void drawPanels(JSONArray tabs) {
        int at = ShelfPanels.indexOf(tabs, parent);
        if (tabs == null || tabs.length() < 2 || at < 0) {
            panels = null;
            panelsDrawn = "";
            panelStrip.removeAllViews();
            panelTabs.setVisibility(View.GONE);
            panelRule.setVisibility(View.GONE);
            return;
        }
        panels = tabs;
        String drawn = tabs.toString() + "|" + at;
        if (drawn.equals(panelsDrawn)) return;
        panelsDrawn = drawn;
        panelStrip.removeAllViews();
        for (int i = 0; i < tabs.length(); i++) {
            JSONObject p = tabs.optJSONObject(i);
            if (p == null) continue;
            final int index = i;
            boolean on = i == at;
            LinearLayout tab = new LinearLayout(this);
            tab.setOrientation(LinearLayout.VERTICAL);
            tab.setGravity(Gravity.CENTER_HORIZONTAL);
            tab.setBackground(t.pressable(null));
            TextView name = t.text(this, ShelfPanels.label(p), Type.LABEL, on ? t.ink : t.inkMuted, on);
            name.setSingleLine(true);
            name.setGravity(Gravity.CENTER);
            name.setPadding(dp(12), 0, dp(12), 0);
            tab.addView(name, new LinearLayout.LayoutParams(-2, 0, 1));
            View line = new View(this);
            line.setBackground(DaysideTheme.round(on ? t.primary : android.graphics.Color.TRANSPARENT, dp(2)));
            LinearLayout.LayoutParams lineLp = new LinearLayout.LayoutParams(-1, dp(3));
            lineLp.setMarginStart(dp(8));
            lineLp.setMarginEnd(dp(8));
            tab.addView(line, lineLp);
            tab.setContentDescription(ShelfPanels.label(p) + (on ? ", selected" : ""));
            tab.setAccessibilityDelegate(new View.AccessibilityDelegate() {
                @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                    super.onInitializeAccessibilityNodeInfo(host, info);
                    info.setSelected(index == ShelfPanels.indexOf(panels, parent));
                    info.setClassName("android.widget.TabWidget");
                }
            });
            tab.setOnClickListener(v -> {
                int now = ShelfPanels.indexOf(panels, parent);
                if (index != now) showPanel(index, index > now ? 1 : -1, "tap");
            });
            UiTelemetry.tag(tab, "browse.panel_tab");
            panelStrip.addView(tab, new LinearLayout.LayoutParams(-2, -1));
        }
        panelTabs.setVisibility(View.VISIBLE);
        panelRule.setVisibility(View.VISIBLE);
        final View shown = panelStrip.getChildAt(at);
        if (shown != null) panelTabs.post(() -> panelTabs.smoothScrollTo(Math.max(0, shown.getLeft() - dp(24)), 0));
    }

    /** Shows the shelf's panel {@code index}: the list slides out the way of the swipe and the panel's level slides in. */
    private void showPanel(int index, int direction, String how) {
        JSONObject p = panels == null ? null : panels.optJSONObject(index);
        if (p == null) return;
        final String to = p.optString("id");
        try { UiTelemetry.event("Browse", "browse.panel", new JSONObject().put("panel", p.optString("key")).put("how", how)); }
        catch (org.json.JSONException ignored) { }
        prefs().edit().putString(ShelfPanels.rememberKey(shelfRoot), to).apply();
        float w = scroller.getWidth();
        column.animate().cancel();
        column.animate().translationX(direction > 0 ? -w : w).alpha(0f).setDuration(120).withEndAction(() -> {
            parent = to;
            ++generation;
            buildPage();
            startLevel();
            scroller.scrollTo(0, 0);
            column.setTranslationX(direction > 0 ? w : -w);
            column.animate().translationX(0).alpha(1f).setDuration(160).start();
            scroller.announceForAccessibility(ShelfPanels.label(p));
        }).start();
    }

    // ── searching one level (LevelSearch, owner 2026-12-15) ─────────────────

    /** This page's search field (one per page: the header is drawn again around it, so what is typed stays). */
    private EditText levelField;
    /** The rows as they were before a search (null while not searching), and the window they were read from. */
    private List<JSONObject> beforeSearch;
    private int beforeWindow;
    /** A small level read whole for its search, kept for the next words. */
    private List<JSONObject> wholeLevel;
    private int searchGen;
    private final Runnable levelSearchNow = () -> searchLevel(levelField == null ? "" : levelField.getText().toString());

    /**
     * The search field of a browse level or a songbook: words find titles of this level only (LevelSearch); on a
     * songbook a number goes to that song (the Hymn number field, HymnNumber).
     */
    private View levelField() {
        if (levelField != null) {
            if (levelField.getParent() instanceof ViewGroup) ((ViewGroup) levelField.getParent()).removeView(levelField);
            return levelField;
        }
        EditText f = new EditText(this);
        t.style(f, Type.BODY, t.ink, false);
        f.setHintTextColor(t.inkMuted);
        String hint = songbook() ? "Hymn number or title" : "Search " + (title.isEmpty() ? "here" : title);
        f.setHint(hint);
        f.setContentDescription(hint);
        f.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        f.setSingleLine(true);
        f.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        f.setCompoundDrawablesRelativeWithIntrinsicBounds(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search, 0, 0, 0);
        f.setCompoundDrawablePadding(dp(Space.S));
        if (f.getCompoundDrawablesRelative()[0] != null) f.getCompoundDrawablesRelative()[0].setTint(t.inkMuted);
        f.setBackground(t.round(t.surface, Radius.SMALL));
        f.setPadding(dp(12), dp(10), dp(12), dp(10));
        f.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable e) {
                main.removeCallbacks(levelSearchNow);
                // A number scrolls at once (as the Hymn number field did); words wait for a pause.
                if (songbook() && LevelSearch.isNumber(e.toString())) levelSearchNow.run();
                else main.postDelayed(levelSearchNow, LevelSearch.DEBOUNCE_MS);
            }
        });
        f.setOnEditorActionListener((v, actionId, e) -> {
            main.removeCallbacks(levelSearchNow);
            searchLevel(v.getText().toString());
            android.view.inputmethod.InputMethodManager im = getSystemService(android.view.inputmethod.InputMethodManager.class);
            if (im != null) im.hideSoftInputFromWindow(v.getWindowToken(), 0);
            return true;
        });
        UiTelemetry.tag(f, "browse.level_search");
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(Space.S);
        f.setLayoutParams(lp);
        levelField = f;
        return f;
    }

    /** Searches this level for what is typed (LevelSearch); nothing typed puts the level back as it was. */
    private void searchLevel(String raw) {
        final String q = raw == null ? "" : raw.trim();
        if (songbook() && LevelSearch.isNumber(q)) {
            endSearch();
            boolean found = scrollToHymn(q);
            try { UiTelemetry.event("Browse", "browse.hymn_number", new JSONObject().put("found", found)); } catch (Exception never) { }
            return;
        }
        if (q.isEmpty()) { endSearch(); return; }
        if (beforeSearch == null) { beforeSearch = new ArrayList<>(rows); beforeWindow = windowStart; }
        final int mine = ++searchGen;
        final LevelSearch.Way way = LevelSearch.way(LetterIndex.more(beforeSearch, beforeWindow), LetterIndex.totalOf(beforeSearch),
                LetterIndex.sorted(beforeSearch));
        if (way == LevelSearch.Way.LOADED) { showFound(LevelSearch.found(beforeSearch, q), q, way); return; }
        if (way == LevelSearch.Way.WHOLE && wholeLevel != null) { showFound(LevelSearch.found(wholeLevel, q), q, way); return; }
        status.setText("Searching " + (title.isEmpty() ? "" : title + " ") + "for “" + q + "”…");
        final String asked = parent;
        final String videoKind = videoLevelKind();
        io.execute(() -> {
            List<JSONObject> got = new ArrayList<>();
            boolean failed = false;
            try {
                if (way == LevelSearch.Way.WHOLE) {
                    for (int skip = 0; skip < LevelSearch.SMALL && mine == searchGen; skip += LetterIndex.PAGE) {
                        if (!readPage(asked, skip, videoKind, got)) break;
                    }
                } else {
                    JSONObject at = new JSONObject(media.seek(asked, q, WAIT_MS));
                    int skip = at.optBoolean("ok") ? at.optInt("skip", -1) : -1;
                    if (skip < 0) failed = true;
                    for (int page = 0; !failed && page < LevelSearch.PREFIX_PAGES && mine == searchGen; page++) {
                        List<JSONObject> one = new ArrayList<>();
                        boolean more = readPage(asked, skip + page * LetterIndex.PAGE, videoKind, one);
                        boolean past = false;
                        for (JSONObject r : one) { if (LevelSearch.startsWith(r, q)) got.add(r); else past = true; }
                        if (past || !more) break;
                    }
                }
            } catch (Exception notNow) {
                failed = true;
                Log.w(TAG, "level search failed: " + notNow.getClass().getSimpleName());
            }
            final boolean miss = failed;
            main.post(() -> {
                if (mine != searchGen || isFinishing() || !same(asked, parent) || beforeSearch == null) return;
                if (miss) { status.setText(dev.daysidestation.dayside.shellkit.FailureWords.line(dev.daysidestation.dayside.shellkit.FailureWords.Cause.HOME_SLOW)); return; }
                if (way == LevelSearch.Way.WHOLE) { wholeLevel = got; showFound(LevelSearch.found(got, q), q, way); }
                else showFound(got, q, way);
            });
        });
    }

    /** One page of a level from title {@code skip} into {@code into} (its titles only); whether the level goes on past it. */
    private boolean readPage(String levelId, int skip, String videoKind, List<JSONObject> into) throws Exception {
        JSONObject a = new JSONObject(media.browse(LetterIndex.pageId(levelId, skip), 0, LetterIndex.PAGE, WAIT_MS, videoKind));
        if (!a.optBoolean("ok")) throw new java.io.IOException("not answered");
        JSONArray items = a.optJSONArray("items");
        boolean more = false;
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject n = items.optJSONObject(i);
            if (n == null) continue;
            if (n.optString("id").startsWith("m:")) more = true;
            else if (LetterIndex.content(n)) into.add(n);
        }
        return more;
    }

    /** The titles a search found, in the level's own cells; the status line says how many. */
    private void showFound(List<JSONObject> found, String q, LevelSearch.Way way) {
        JSONArray arr = new JSONArray();
        for (JSONObject r : found) arr.put(r);
        windowStart = 0;
        draw(arr, null, false);
        status.setText(LevelSearch.words(found.size(), q, way));
        try { UiTelemetry.event("Browse", "browse.level_search", new JSONObject().put("way", way.name().toLowerCase(java.util.Locale.ROOT)).put("found", found.size())); }
        catch (org.json.JSONException ignored) { }
    }

    /** The level back as it was before its search. */
    private void endSearch() {
        searchGen++;
        if (beforeSearch == null) return;
        List<JSONObject> back = beforeSearch;
        beforeSearch = null;
        windowStart = beforeWindow;
        JSONArray arr = new JSONArray();
        for (JSONObject r : back) arr.put(r);
        draw(arr, null, false);
    }

    /** A hymn asked for while its page was still loading: looked for again once that page lands. */
    private String pendingHymn;

    /**
     * Scrolls a songbook to the hymn whose number is {@code typed}; a hymn on a page not
     * loaded yet loads the next page and looks again (HymnNumber.find). False when there is none
     * (or not yet).
     */
    private boolean scrollToHymn(String typed) {
        int i = HymnNumber.find(rows, typed, pageLoading);
        if (i == HymnNumber.LOAD_MORE) {
            // Kept while a page is on its way: looked for again when it lands.
            pendingHymn = typed;
            JSONObject last = rows.isEmpty() ? null : rows.get(rows.size() - 1);
            if (!pageLoading && last != null && last.optString("id").startsWith("m:")) loadMore(last);
            return false;
        }
        pendingHymn = null;
        if (i < 0) return false;
        String id = rows.get(i).optString("id");
        for (int c = 0; c < results.getChildCount(); c++) {
            View v = results.getChildAt(c);
            if (id.equals(v.getTag(R.id.dayside_browse_row_id))) {
                final View row = v;
                scroller.post(() -> scroller.smoothScrollTo(0, Math.max(0, results.getTop() + row.getTop() - dp(Space.S))));
                return true;
            }
        }
        return false;
    }

    /** A row's menu: long-press (with a haptic tick) and TalkBack's "More options for <title>" open its sheet. */
    private void attachMenu(View row, List<MediaKind.RowAction> menu, JSONObject n) { attachMenu(row, menu, n, null); }

    /** As above; {@code drillKind} ("episode", "season") adds TalkBack's Open and Up to (a swipe's actions). */
    private void attachMenu(View row, List<MediaKind.RowAction> menu, JSONObject n, String drillKind) {
        if (menu.isEmpty()) return;
        String name = n.optString("title", "Untitled");
        row.setOnLongClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
            action("row_menu");
            rowMenu(v, menu, n);
            return true;
        });
        row.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                // Still a button to TalkBack (ListItem's own delegate is replaced by this one).
                info.setClassName(android.widget.Button.class.getName());
                info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(R.id.dayside_browse_row_menu, "More options for " + name));
                if (drillKind != null) drillActions(info);
            }
            @Override public boolean performAccessibilityAction(View host, int action, Bundle args) {
                if (action == R.id.dayside_browse_row_menu) { rowMenu(host, menu, n); return true; }
                if (drillKind != null && drillAction(action, n, drillKind)) return true;
                return super.performAccessibilityAction(host, action, args);
            }
        });
    }

    /** The album's own artist (its by-line), for a track's "only when not the album's". */
    private String pageArtist() {
        return "album".equals(MediaKind.normal(kind)) && about != null && !about.optString("byline").isEmpty() ? about.optString("byline") : subtitle;
    }

    /** The title this phone (or the screen shown in the mini player) is playing, or "". */
    private static String playingTitle() {
        dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry e = dev.daysidestation.dayside.shellkit.NowPlayingNote.current();
        return e == null || e.starting ? "" : e.title;
    }

    /** Whether this row is what is playing: its title is the mini player's (a page's rows only). */
    private boolean isPlayingRow(JSONObject n) {
        if (!"level".equals(mode)) return false;
        String playing = playingTitle();
        return !playing.isEmpty() && playing.equalsIgnoreCase(n.optString("title")) && n.optString("id").startsWith("p:");
    }

    /** The mini player's item changed: the rows that were or now are playing are drawn again. */
    private final dev.daysidestation.dayside.shellkit.NowPlayingNote.Listener playingChanged = () -> main.post(() -> {
        // A film's or an episode's page: its primary says Open player while a player holds this item.
        if (!isDestroyed() && videoLeafPage() && started && !inPlayerTarget().equals(inPlayerShown)) fillHeader();
        // The split button follows the screen the phone controls: a new remote session moves its chip.
        if (!isDestroyed() && shownSplit != null && shownSplit.chip) {
            dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry c = dev.daysidestation.dayside.shellkit.NowPlayingNote.current();
            String control = c == null ? "" : c.target;
            if (!control.equals(splitControl)) { splitControl = control; shownSplit.bind(); }
        }
        if (isDestroyed() || rows.isEmpty() || !"level".equals(mode)) return;
        String now = playingTitle();
        if (now.equals(playingShown)) return;
        playingShown = now;
        redrawRows();
    });

    /** A page whose playable rows are a book's parts, a series' lectures or an album's tracks (numbered, not covered). */
    /** Rows counted when oneCover was last asked, and its answer (rows only grow as pages load). */
    private int oneCoverRows = -1;
    private boolean oneCoverWas;

    /**
     * An item's page whose playable rows all wear its cover (a book of poems, a collection of talks):
     * one cover in the header, then a compact numbered list (RowLine.oneCover).
     */
    private boolean oneCoverPage() {
        if (!detail()) return false;
        if (rows.size() != oneCoverRows) {
            oneCoverRows = rows.size();
            oneCoverWas = RowLine.oneCover(rows, art);
        }
        return oneCoverWas;
    }

    private static boolean isPartPage(String pageKind) {
        String k = MediaKind.normal(pageKind);
        // An album's tracks too: the album's cover on every row said nothing (2026-11-27), and a
        // compilation's own art goes too: the number is enough.
        return "book".equals(k) || "series".equals(k) || "album".equals(k);
    }

    /** A row's page, with the list it came from as the paging set (the level's rows, or its search group). */
    private void openDetail(JSONObject n, String k, String searchGroup) {
        String id = n.optString("id");
        Intent i = new Intent(this, BrowseActivity.class).putExtra("mode", "level").putExtra("parent", id).putExtra("kind", k)
                .putExtra("title", n.optString("title")).putExtra("subtitle", n.optString("byline", n.optString("subtitle", ""))).putExtra("art", n.optString("artUrl", ""))
                .putExtra(EXTRA_ROW_WATCHED, n.optBoolean("watched")).putExtra(EXTRA_ROW_RESUME, n.optLong("resumeSec", 0))
                .putExtra(EXTRA_ROW_WATCHED_AT, n.optString("watchedAt", ""))
                .putExtra(EXTRA_FROM_TITLE, title == null ? "" : title)
                .putExtra(EXTRA_FROM_PAGE, parent == null ? "" : parent)
                // What the tapped row knows of its children: the list reserves that many rows on the first frame.
                .putExtra(EXTRA_ROW_COUNT, n.optInt("trackCount", n.optInt("childCount", n.optInt("leafCount", 0))));
        List<JSONObject> from = searchGroup != null ? searchGroups.get(searchGroup) : rows;
        String childDefault = searchGroup != null ? k : childKind(kind, id);
        // A film's or show's page does not page through its neighbours (a swipe is for books and albums).
        Neighbours set = from == null || MediaKind.isVideo(k) ? Neighbours.NONE : Neighbours.fromRows(from, id, childDefault);
        if (set.pages()) i.putExtra(EXTRA_NEIGHBOURS, set.toJson()).putExtra(EXTRA_INDEX, set.index);
        startActivityForResult(i, REQ_DETAIL);
    }

    /** A long level's next page, appended in place of its More row (which comes back when home did not answer). */
    /** A More page is on its way (its More row is gone from the list until it lands). */
    private boolean pageLoading;

    private void loadMore(JSONObject more) {
        if (more.optBoolean("earlier")) { if (!pageLoading) loadEarlier(more); return; }
        final String moreId = more.optString("id");
        pageLoading = true;
        // By id: the row's own object may be an earlier answer's copy of the one in the list.
        rows.removeIf(r -> moreId.equals(r.optString("id")));
        keyed.show(rows);
        final int mine = generation;
        io.execute(() -> {
            JSONObject answer;
            String reason = "";
            try { answer = new JSONObject(media.browse(moreId, 0, 50, WAIT_MS, videoLevelKind())); } catch (Exception e) { answer = null; reason = reasonOf(e); }
            JSONObject a = answer;
            String why = reason;
            main.post(() -> {
                if (mine != generation || isFinishing()) return;
                pageLoading = false;
                if (a == null || !a.optBoolean("ok")) {
                    pendingHymn = null;   // the hymn's page did not come: nothing to scroll to
                    QueueSnackbar.show(this, dev.daysidestation.dayside.shellkit.FailureWords.line(causeOf(a, why)), null);
                    rows.add(more);
                    keyed.show(rows);
                    return;
                }
                if (a.optJSONObject("level") != null) textLevel = a.optJSONObject("level");
                draw(a.optJSONArray("items") == null ? new JSONArray() : a.optJSONArray("items"),
                        a.optBoolean("offline") ? causeOf(a, "") : null, true);
            });
        });
    }

    private void rowMenu(View anchor, List<MediaKind.RowAction> actions, JSONObject n) {
        final String id = n.optString("id"), name = n.optString("title", "Untitled"), sub = n.optString("subtitle", ""), cover = n.optString("artUrl", "");
        // The sheet's header says what a compact row has no second line for: a compilation's own
        // artist, a part's place (RowLine.sheetLine).
        String said = video() ? sub : "level".equals(mode) ? RowLine.sheetLine(kind, n, pageArtist(), partPlaces == null ? null : partPlaces.optJSONObject(contentIdOf(id))) : sub;
        // A search row of scripture, a talk, a hymn or a poem (spec 10.3): its own words and targets.
        final boolean text = MODE_SEARCH.equals(mode) && !n.optString("textKind", "").isEmpty();
        if (text) said = TextRows.line(n);
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "Browse")
                .item(cover.isEmpty() ? art : cover, dev.daysidestation.dayside.shellkit.CoverFace.glyphKind(
                        dev.daysidestation.dayside.shellkit.CoverFace.isVideo(n.optBoolean("video"), n.optString("kind")),
                        text ? dev.daysidestation.dayside.shellkit.CoverGlyph.of(TextRows.glyph(n))
                                : MediaKind.spoken(kind) ? dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK : dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.TRACK),
                        text ? TextRows.title(n) : name, said, "");
        for (MediaKind.RowAction a : actions) {
            if (text && textRowAction(sheet, a, n)) continue;
            switch (a) {
                case PLAY_NEXT: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play_next, "Play next", () -> enqueue(id, true, name)); break;
                case ADD_TO_QUEUE: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_queue_add, "Add to queue", () -> enqueue(id, false, name)); break;
                case GO_TO_ALBUM: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album, "Go to album", () -> goToParent(id, "album")); break;
                case GO_TO_ARTIST: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person, "Go to artist", () -> goToParent(id, "artist")); break;
                // One music track, or its album (2026-11-27: Keep on a track kept its whole album).
                case KEEP_TRACK: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, KeepChoices.words(KeepChoices.TRACK),
                        () -> { action("keep_track"); KeepFlow.start(this, KeepChoices.trackKeepId(id), name); }); break;
                case KEEP_ALBUM: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album, KeepChoices.words(KeepChoices.ALBUM),
                        () -> { action("keep_album"); KeepFlow.start(this, id, "album".equals(MediaKind.normal(kind)) ? title : ""); }); break;
                case PLAY_FROM_HERE: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play from here", () -> play(id, false, name, sub, cover, null, -1, MediaKind.spoken(kind), n.optString("textKind", ""))); break;
                case MARK_FINISHED_UP_TO_HERE: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, "Mark finished up to here", () -> {
                    List<String> upTo = new ArrayList<>();
                    for (String t : trackIds()) { upTo.add(t); if (t.equals(contentIdOf(id))) break; }
                    markFinished(upTo, true, "everything up to " + name, true);
                }); break;
                case PLAY: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, "Play", () -> play(id, false, name, sub, cover, null, -1, MediaKind.spoken(kind), n.optString("textKind", ""))); break;
                case PLAY_ON: sheet.row(R.drawable.dayside_np_cast, "Play on…", () -> playOn(id, name, sub, cover)); break;
                case PLAY_FROM_START: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Play from the start", () -> play(id, false, name, sub, cover, null, 0, MediaKind.spoken(kind), n.optString("textKind", ""))); break;
                case MARK_WATCHED: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check, "Mark watched", () -> markFinished(java.util.Collections.singletonList(contentIdOf(id)), true, name, false)); break;
                case MARK_UNWATCHED: sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Mark unwatched", () -> markFinished(java.util.Collections.singletonList(contentIdOf(id)), false, name, false)); break;
                default: break;
            }
        }
        sheet.show();
    }

    // ── search rows of scripture, talks, hymns and poems (readalong spec 10.2, 10.3) ──

    /** A by-words row's line: the query's words in full ink, the rest in the line's own muted ink. */
    private CharSequence matchedInk(String line, String query) {
        int[] r = TextRows.highlights(line, query);
        if (r.length == 0) return line;
        android.text.SpannableString s = new android.text.SpannableString(line);
        for (int i = 0; i + 1 < r.length; i += 2) {
            s.setSpan(new android.text.style.ForegroundColorSpan(t.ink), r[i], r[i + 1], android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        return s;
    }

    /** How long a chapter's tap waits for its volume's books before it plays the chapter alone. */
    private static final long BOOK_WAIT_MS = 3_000;

    /**
     * The list a text row plays in and Go to opens (on the main thread; "" for none): home's
     * listId on the row; from an older home without it, a talk's conference and a poem's
     * collection from the id, a chapter's book from its volume's level (asked once per page off
     * the main thread); a hymn none.
     */
    private void textList(JSONObject n, java.util.function.Consumer<String> then) {
        String cid = n.optString("contentId", "");
        // Home names it (metadata.listId); the lookups below are only for an older home that does not.
        String told = TextRows.listOf(n);
        if (told != null) { then.accept(told); return; }
        String vol = "scripture".equals(n.optString("textKind")) ? TextRows.volume(cid) : "";
        if (vol.isEmpty()) { then.accept("hymn".equals(n.optString("textKind")) ? "" : TextRows.container(cid)); return; }
        String book = TextRows.bookName(n);
        JSONObject known = volumeLevels.get(vol);
        if (known != null) { then.accept(TextRows.bookIn(known, book)); return; }
        textIo.execute(() -> {
            JSONObject level = null;
            String why = "";
            try {
                JSONObject a = new JSONObject(media.textBrowse("scripture/" + vol, BOOK_WAIT_MS));
                if (a.optBoolean("ok")) level = a; else why = dev.daysidestation.dayside.shellkit.FailureWords.reasonOf(a);
            } catch (Exception unreachable) { why = unreachable.getClass().getSimpleName(); }
            JSONObject got = level;
            String failed = why;
            main.post(() -> {
                if (isDestroyed()) return;
                if (got != null) volumeLevels.put(vol, got);
                String found = TextRows.bookIn(got, book);
                // Never the book's name: whether it was found, and why not.
                if (found.isEmpty()) Log.i(TAG, "search: a chapter's book was not found" + (failed.isEmpty() ? "" : " (" + failed + ")"));
                then.accept(found);
            });
        });
    }

    /**
     * A search text row's tap (spec 10.3): Now playing opens at once on the item's header
     * (Starting: title, byline, cover, textKind, and a verse's or paragraph's block), and the
     * item plays from itself with its book, conference or collection after it (a hymn alone)
     * once that is known. {@code atMs} 0: from the start; -1: home's place.
     */
    private void playText(JSONObject n, long atMs, int block) {
        String cid = n.optString("contentId", "");
        String shown = "p:" + cid;
        if (cid.isEmpty()) return;
        if (!onTarget.isEmpty()) {
            if (!playGuard.admit("play|" + shown, SystemClock.elapsedRealtime())) return;
            action("play_on_screen");
            playOnTarget(shown, false, n.optString("title", "Untitled"), TextRows.byline(n), n.optString("artUrl", ""), MediaKind.spoken(n.optString("kind", "")));
            return;
        }
        if (!playGuard.admit("play|" + shown, SystemClock.elapsedRealtime())) return;
        action("play");
        String textKind = n.optString("textKind", "");
        String rowKind = n.optString("kind", "");
        String name = n.optString("title", "Untitled");
        Intent now = Starting.put(new Intent(this, NowPlayingActivity.class)
                .putExtra(NowPlayingActivity.EXTRA_TARGET, NowPlayingActivity.LOCAL)
                .putExtra(Starting.EXTRA_LONG, MediaKind.spoken(rowKind))
                .putExtra(Starting.EXTRA_VIDEO, false)
                .putExtra(Starting.EXTRA_TEXT_KIND, textKind)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), shown, name, TextRows.byline(n), n.optString("artUrl", ""));
        if (block >= 0) now.putExtra(Starting.EXTRA_BLOCK, block);
        MediaController held = controller;
        boolean connected = held != null && held.isConnected();
        MediaItem heldItem = connected ? held.getCurrentMediaItem() : null;
        String previous = Starting.previousAt(connected, heldItem == null ? null : heldItem.mediaId,
                dev.daysidestation.dayside.shellkit.NowPlayingNote.forTarget(NowPlayingActivity.LOCAL));
        if (previous != null) now.putExtra(Starting.EXTRA_PREVIOUS, previous);
        startActivity(now);
        String source = QueueVerbs.label(shown, name, title, field != null ? field.getText().toString() : "");
        textList(n, list -> withController(shown, c -> {
            MediaItem request = QueueTag.request(NowPlayingActivity.playRequest(TextRows.tapId(n, list), false, false), source);
            // A verse or paragraph places itself: home's place is not stepped back first (ResumeStepBack).
            if (block >= 0) request = LibraryCallback.withoutStepBack(request);
            if (atMs >= 0) c.setMediaItem(request, atMs);
            else c.setMediaItem(request);
            c.prepare();
            c.play();
        }));
    }

    /**
     * A search text row's hold-sheet verb, when it differs from a music row's (spec 10.3): Play
     * from the start (a verse's plays its chapter), Copy, Go to its book or conference, Keep its
     * book or conference. False for the verbs a text row shares with music (Play on, Play next…).
     */
    private boolean textRowAction(dev.daysidestation.dayside.shellkit.ItemSheet sheet, MediaKind.RowAction a, JSONObject n) {
        String name = n.optString("title", "Untitled");
        switch (a) {
            case PLAY_FROM_START:
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, TextRows.playFromStartWords(n.optString("kind")),
                        () -> playText(n, 0, -1));
                return true;
            case COPY:
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_copy, TextWords.COPY, () -> copyText(n));
                return true;
            case GO_TO_ALBUM:
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album, TextRows.goToWords(n), () -> goToText(n));
                return true;
            case KEEP_TRACK: {
                String one = n.optString("id", "");
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, TextRows.keepOneWords(n.optString("textKind")),
                        () -> { action("keep_track"); KeepFlow.start(this, KeepChoices.trackKeepId(one), name); });
                return true;
            }
            case KEEP_ALBUM: {
                boolean scripture = "scripture".equals(n.optString("textKind"));
                String whole = scripture ? TextRows.bookName(n) : n.optString("conference", "");
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_album, TextRows.keepWholeWords(whole),
                        () -> textList(n, list -> {
                            if (list.isEmpty()) { QueueSnackbar.show(this, "Can't find it now", null); return; }
                            action("keep_album");
                            KeepFlow.start(this, "c:" + list, whole);
                        }));
                return true;
            }
            default:
                return false;
        }
    }

    /** Go to Alma, Go to October 2025: the row's book page (its chapter grid) or its conference. */
    private void goToText(JSONObject n) {
        action("go_to_album");
        boolean scripture = "scripture".equals(n.optString("textKind"));
        String name = scripture ? TextRows.bookName(n) : n.optString("conference", "");
        textList(n, list -> {
            if (isFinishing()) return;
            if (list.isEmpty()) { QueueSnackbar.show(this, scripture ? "Can't find its book now" : "Can't find its conference now", null); return; }
            open(this, "level", "c:" + list, scripture ? "scripture-book" : "series", name,
                    scripture ? n.optString("volumeTitle", "") : "", "");
        });
    }

    /**
     * Copy on a verse found by search: its words and reference as Now playing copies them
     * (TextModel.copyText, the text asked of the payload: kept, warm or from home), else the
     * verse's words the row came with. "Copied" below Android 13 (which confirms a copy itself), or "Couldn't copy that" when nothing reached the clipboard.
     */
    private void copyText(JSONObject n) {
        action("copy");
        String cid = n.optString("contentId", "");
        int block = n.optInt("block", -1);
        String fallback = n.optString("verseText", "").isEmpty() ? "" : n.optString("verseText") + "\n— " + TextRows.title(n);
        textIo.execute(() -> {
            String words = null;
            if (block >= 0) {
                try {
                    TextStage.Answer a = TextStage.Rules.read(media.trackText(cid, 6_000));
                    if (a.model != null) words = a.model.copyText(block);
                } catch (Exception unavailable) { words = null; }
            }
            String copy = words != null && !words.isEmpty() ? words : fallback;
            main.post(() -> {
                if (isDestroyed()) return;
                android.content.ClipboardManager clip = getSystemService(android.content.ClipboardManager.class);
                if (copy.isEmpty() || clip == null) { QueueSnackbar.show(this, TextWords.COPY_FAILED, null); return; }
                try {
                    clip.setPrimaryClip(android.content.ClipData.newPlainText(TextRows.title(n), copy));
                } catch (SecurityException denied) {
                    QueueSnackbar.show(this, TextWords.COPY_FAILED, null);
                    return;
                }
                // Android 13 and later confirm a copy themselves (as Now playing's Copy).
                if (android.os.Build.VERSION.SDK_INT < 33) QueueSnackbar.show(this, TextWords.COPIED, null);
            });
        });
    }

    /** Go to album / artist: the track's own parents (its info's ids). */
    private void goToParent(String mediaId, String which) {
        action("go_to_" + which);
        String cid = contentIdOf(mediaId);
        io.execute(() -> {
            JSONObject p = null;
            try {
                JSONObject parents = new JSONObject(media.parents(cid, WAIT_MS)).optJSONObject("parents");
                p = parents == null ? null : parents.optJSONObject(which);
            } catch (Exception unreachable) { }
            JSONObject page = p;
            main.post(() -> {
                if (isFinishing()) return;
                if (page == null) { QueueSnackbar.show(this, "Can't find its " + which + " now", null); return; }
                open(this, "level", page.optString("id"), page.optString("kind"), page.optString("title"), "", "");
            });
        });
    }

    // ── playing ─────────────────────────────────────────────────────────────

    /**
     * Runs {@code then} on the connected controller. Taps while it connects share the one
     * future (each used to build its own controller, and the earlier one was never released).
     */
    /** @param mediaId what is being played, so a failure here gives back the mini player's start for it */
    private Runnable guardOff;

    private void withController(String mediaId, java.util.function.Consumer<MediaController> then) {
        // After a contained Media3 failure (MainLoopGuard) this page's controller is dropped; the next tap builds a new one.
        if (guardOff == null) guardOff = MainLoopGuard.onContained(() -> {
            if (pending != null) MediaController.releaseFuture(pending);
            else if (controller != null) controller.release();
            pending = null;
            controller = null;
        });
        if (controller != null && controller.isConnected()) {
            try { then.accept(controller); } finally { playGuard.done(); }
            return;
        }
        if (pending == null || pending.isDone()) {
            // None yet, or a finished one whose controller has gone: releasing the future releases that controller.
            if (pending != null) MediaController.releaseFuture(pending);
            controller = null;
            // The application's context: a play's tap often finishes this page (Now playing opens with
            // CLEAR_TOP), and Android drops a finished activity's bindings itself; releasing a controller
            // bound to it afterwards unbinds twice and crashed the app ("Service not registered").
            android.content.Context app = getApplicationContext();
            SessionToken token = new SessionToken(app, new ComponentName(app, DaysideMediaService.class));
            pending = new MediaController.Builder(app, token).buildAsync();
        }
        final ListenableFuture<MediaController> mine = pending;
        mine.addListener(() -> {
            if (isDestroyed() || mine != pending) { playGuard.done(); return; }
            try { controller = mine.get(); then.accept(controller); }
            catch (Exception failed) {
                QueueSnackbar.show(this, "This phone's player didn't answer. Try again", null);
                // A start already shown on the mini player goes back to what played before.
                dev.daysidestation.dayside.shellkit.NowPlayingNote.abandonStart(NowPlayingActivity.LOCAL, mediaId);
            }
            finally { playGuard.done(); }
        }, main::post);
    }

    private void play(String mediaId, boolean shuffle, String name, String by, String cover) {
        play(mediaId, shuffle, name, by, cover, null, -1, MediaKind.spoken(kind));
    }

    private void play(String mediaId, boolean shuffle, String name, String by, String cover, String stage, long atMs) {
        play(mediaId, shuffle, name, by, cover, stage, atMs, MediaKind.spoken(kind) || "chapters".equals(stage));
    }

    /**
     * Plays here and opens Now playing. A container plays whole (a book resumes); a track plays
     * from itself in its list. Now playing opens on the tapped item at once (Starting), not on
     * "Nothing playing" while the player fetches it. A shuffle is asked of home with the
     * request (the queue that was playing is never shuffled first). {@code stage}: Now
     * playing opens on its chapters; {@code atMs} ≥ 0: from that place (Play from the start).
     */
    /** @param longItem a book, a talk or a part of one: Now playing's Starting frame is a book's (StartFrame) */
    private void play(String mediaId, boolean shuffle, String name, String by, String cover, String stage, long atMs, boolean longItem) {
        play(mediaId, shuffle, name, by, cover, stage, atMs, longItem, "");
    }

    /** @param textKind the tapped row's textKind ("" for none): Now playing opens on the text stage from the tap (TextStage) */
    private void play(String mediaId, boolean shuffle, String name, String by, String cover, String stage, long atMs, boolean longItem, String textKind) {
        // A Movies or Shows page plays as video: the explicit flag, never a guess from the id (a video is never shuffled).
        final boolean video = MediaKind.isVideo(kind) && !shuffle;
        // A second tap on the same item within a second, or while the first is starting, is dropped.
        if (!playGuard.admit((shuffle ? "shuffle|" : "play|") + mediaId, SystemClock.elapsedRealtime())) return;
        if (!onTarget.isEmpty()) {
            action("play_on_screen");
            playOnTarget(mediaId, shuffle, name, by, cover, longItem);
            return;
        }
        action(shuffle ? "shuffle" : "play", mediaId);
        // One Now playing: an open one takes the new item (onNewIntent reads the Starting extras).
        Intent now = Starting.put(new Intent(this, NowPlayingActivity.class)
                .putExtra(NowPlayingActivity.EXTRA_TARGET, NowPlayingActivity.LOCAL)
                .putExtra(Starting.EXTRA_LONG, longItem)
                .putExtra(Starting.EXTRA_VIDEO, video)
                .putExtra(Starting.EXTRA_TEXT_KIND, textKind == null ? "" : textKind)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), mediaId, name, by, cover);
        if (stage != null) now.putExtra(NowPlayingActivity.EXTRA_STAGE, stage);
        // What plays now, said at the tap: the player may hold the tapped item before Now playing connects (Starting).
        MediaController held = controller;
        boolean connected = held != null && held.isConnected();
        MediaItem heldItem = connected ? held.getCurrentMediaItem() : null;
        String previous = Starting.previousAt(connected, heldItem == null ? null : heldItem.mediaId,
                dev.daysidestation.dayside.shellkit.NowPlayingNote.forTarget(NowPlayingActivity.LOCAL));
        if (previous != null) now.putExtra(Starting.EXTRA_PREVIOUS, previous);
        startActivity(now);
        // The queue's source: what "Next from …" names (queue spec §3).
        String source = QueueVerbs.label(mediaId, name, title, MODE_SEARCH.equals(mode) && field != null ? field.getText().toString() : "");
        withController(mediaId, c -> {
            MediaItem request = QueueTag.request(NowPlayingActivity.playRequest(mediaId, shuffle, video), source);
            if (atMs >= 0) c.setMediaItem(request, atMs);
            else c.setMediaItem(request);
            c.prepare();
            c.play();
        });
    }

    /**
     * A scoped Browse's play: Now playing opens on the device with the item starting there, and the load is sent
     * from there (as Play on… does for a picked screen).
     */
    private void playOnTarget(String mediaId, boolean shuffle, String name, String by, String cover, boolean longItem) {
        playOnScreen(onTarget, onTargetName, mediaId, shuffle, name, by, cover, longItem);
    }

    /**
     * The split button's play: on this phone as Browse plays, or on the target screen (Now playing opens
     * on it with the item starting). A screen starts the item from its own place: {@code atMs} (Play again,
     * Start over) is this phone's alone.
     */
    private void playTo(PlayButton.Target to, String mediaId, String name, String by, String cover, long atMs, boolean shuffle) {
        if (to == null || to.phone() || !onTarget.isEmpty()) {
            if (shuffle) play(mediaId, true, name, by, cover);
            else play(mediaId, false, name, by, cover, null, atMs);
            return;
        }
        if (!playGuard.admit((shuffle ? "shuffle|" : "play|") + mediaId, SystemClock.elapsedRealtime())) return;
        action(shuffle ? "shuffle_on_screen" : "play_on_screen");
        playOnScreen(to.id, to.name, mediaId, shuffle, name, by, cover, MediaKind.spoken(kind));
    }

    private void playOnScreen(String device, String deviceName, String mediaId, boolean shuffle, String name, String by, String cover, boolean longItem) {
        startActivity(Starting.put(new Intent(this, NowPlayingActivity.class)
                .putExtra(NowPlayingActivity.EXTRA_TARGET, device)
                .putExtra(Starting.EXTRA_TARGET_NAME, deviceName)
                .putExtra(Starting.EXTRA_PLAY, true)
                .putExtra(Starting.EXTRA_SHUFFLE, shuffle)
                .putExtra(Starting.EXTRA_LONG, longItem)
                // The first frame's face (Starting.faceKnown): a Movies or Shows page's item is a video.
                .putExtra(Starting.EXTRA_VIDEO, MediaKind.isVideo(kind) && !shuffle)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), mediaId, name, by, cover));
    }

    private void enqueue(String mediaId, boolean next, String name) {
        action(next ? "play_next" : "add_to_queue");
        // The queue's own verbs: Play next to the end of the next block, Add to queue before the source (QueueVerbs).
        if (QueueVerbs.enqueue(this, mediaId, next, name)) return;
        withController(mediaId, c -> {
            MediaItem item = new MediaItem.Builder().setMediaId(mediaId).build();
            boolean empty = c.getMediaItemCount() == 0;
            if (empty) {
                // It plays now: the mini player shows it at once, not "Nothing" until it lands.
                NowPlayingNotes.starting(mediaId, new String[] { name == null ? "" : name, "", "" });
                c.setMediaItem(item); c.prepare(); c.play();
            }
            else if (next) c.addMediaItem(c.getCurrentMediaItemIndex() + 1, item);
            else c.addMediaItem(item);
            // Nothing queued: it plays now, and says so (audit: it said "Plays next" and sat idle).
            // Starting it shows itself (Now playing); a queued add happens out of sight, so it is said.
            if (!empty) QueueSnackbar.show(this, (next ? "Plays next: " : "Added to the queue: ") + name, null);
        });
    }

    /**
     * Play on: the same picker as Now playing's (this phone first, each screen's state, off
     * ones greyed), open at once from the screens the phone home last saw; each screen is
     * checked in parallel and the list refreshed behind it. This phone plays here; a screen
     * opens Now playing on that screen, showing the item starting, and the load is sent
     * from there.
     */
    private void playOn(String mediaId, String name, String by, String cover) {
        pickScreen(mediaId, name, by, cover, false);
    }

    /** Shuffle play on…: the screen picker without This phone; the pick loads the list shuffled there. */
    private void shuffleOn(String mediaId, String name, String by, String cover) {
        pickScreen(mediaId, name, by, cover, true);
    }

    private void pickScreen(String mediaId, String name, String by, String cover, boolean shuffle) {
        action(shuffle ? "shuffle_on" : "play_on");
        SharedPreferences home = getSharedPreferences("dayside.home", MODE_PRIVATE);
        String cachedJson = home.getString("screens", "");
        List<TargetPicker.Target> targets = new ArrayList<>();
        if (!shuffle) targets.add(new TargetPicker.Target(TargetPicker.LOCAL, "This phone", ""));
        targets.addAll(NowPlayingActivity.cachedScreens(cachedJson));
        int mine = shuffle ? 0 : 1;
        TargetPicker.Shown shown = TargetPicker.show(this, t, targets, "", targets.size() == mine ? "Looking for screens…" : "",
                media, main, (id, label, snapshot) -> {
                    if (TargetPicker.LOCAL.equals(id)) { play(mediaId, false, name, by, cover); return; }
                    action(shuffle ? "shuffle_on_screen" : "play_on_screen");
                    startActivity(Starting.put(new Intent(this, NowPlayingActivity.class)
                            .putExtra(NowPlayingActivity.EXTRA_TARGET, id)
                            .putExtra(Starting.EXTRA_TARGET_NAME, label)
                            .putExtra(RemoteControlService.EXTRA_SNAPSHOT, snapshot)
                            .putExtra(Starting.EXTRA_PLAY, true)
                            .putExtra(Starting.EXTRA_SHUFFLE, shuffle)
                            .putExtra(Starting.EXTRA_LONG, MediaKind.spoken(kind))
                            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), mediaId, name, by, cover));
                });
        refreshScreens(home, cachedJson, targets, mine, shown);
    }

    /** The picker's list, refreshed behind it: new screens are added, the cache kept. */
    private void refreshScreens(SharedPreferences home, String cachedJson, List<TargetPicker.Target> targets, int mine, TargetPicker.Shown shown) {
        screenIo.execute(() -> {
            String fresh = null, problem = "";
            try {
                JSONObject reply = new JSONObject(media.screens(6000));
                JSONArray items = reply.optJSONArray("items");
                if (items != null) fresh = items.toString();
            } catch (Exception e) { problem = "Can't reach home: only this phone"; }
            String list = fresh, note = problem;
            main.post(() -> {
                if (isFinishing()) return;
                if (list != null && !list.equals(cachedJson)) home.edit().putString("screens", list).apply();
                shown.add(list == null ? new ArrayList<>() : NowPlayingActivity.cachedScreens(list),
                        list == null && targets.size() > mine ? "" : note);
            });
        });
    }

    // ── small parts ─────────────────────────────────────────────────────────

    private void action(String verb) { action(verb, ""); }

    /** {@code mediaId}: what a play sent ("" for none); a content id, logged as it is (phone 378). */
    private void action(String verb, String mediaId) {
        try {
            JSONObject d = new JSONObject().put("verb", verb).put("kind", kind);
            if (mediaId != null && !mediaId.isEmpty()) d.put("id", mediaId);
            UiTelemetry.event("Browse", "browse.action", d);
        } catch (Exception ignored) { }
    }

    /** A cover seen before (here or on another screen) draws in this frame; others load off the main thread. */
    private void loadCover(ImageView into, String url, int px) {
        into.setTag(url);
        if (url == null || url.isEmpty()) { into.setImageDrawable(null); return; }
        Bitmap hit = dev.daysidestation.dayside.shellkit.PlaylistArtwork.cached(url, px);
        if (hit != null) { into.setImageBitmap(hit); return; }
        covers.execute(() -> {
            Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(url, px);
            // The view may show another row's cover by now (rows update in place).
            if (b != null) main.post(() -> { if (!isDestroyed() && url.equals(into.getTag())) into.setImageBitmap(b); });
        });
    }

    /** A text link (Retry, More, On this phone): ink, never the accent. */
    private TextView link(String label, String tag, Runnable run) {
        TextView b = t.text(this, label, Type.LABEL, t.ink, true);
        b.setPadding(0, dp(12), dp(16), dp(8));
        b.setBackground(t.pressable(null));
        if (run != null) b.setOnClickListener(v -> run.run());
        UiTelemetry.tag(b, tag);
        return b;
    }

    private SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }

    private static String nz(String s) { return s == null ? "" : s; }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
