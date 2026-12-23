package dev.daysidestation.dayside.cap.nfctap.shell;

import android.os.Bundle;
import dev.daysidestation.dayside.shellkit.R;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.ShellStart;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Only the server supplies card IDs and authority choices. An NFC shortcut can preselect a card. */
public final class AssignmentActivity extends CardSheet {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Set<String> selection = new LinkedHashSet<>();
    private volatile boolean live = true;
    private OtpScreen client;
    private String card;
    private List<String> choices;
    private List<String> original;
    private boolean saving;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) { finish(); return; }
        ShellStart.ensure(this);
        card = getIntent().getStringExtra("card");
        load(false);
    }

    private void load(boolean saved) {
        heading("Card assignments", "Checking your household…");
        secondary("Close", this::finish, false);
        worker.execute(() -> {
            try {
                OtpScreen session = Objects.requireNonNull(OtpScreen.FACTORY.get()).apply(() -> live && !isFinishing());
                List<String> cards = session.cards();
                runOnUiThread(() -> {
                    if (!live || isFinishing()) return;
                    client = session;
                    choices = session.choices();
                    if (card != null && cards.contains(card)) {
                        choose(card, saved);
                        return;
                    }
                    heading("Card assignments", cards.isEmpty() ? "No verified cards are available." :
                            "Choose a verified card to manage who can use it.");
                    for (String id : cards) row(R.drawable.dayside_ic_key, label(id), summary(session.current(id)),
                            () -> choose(id, false));
                    secondary("Close", this::finish, false);
                });
            } catch (Exception unavailable) { failure(false); }
        });
    }

    private static String label(String id) { return "Card · " + id.substring(0, Math.min(id.length(), 8)); }
    private static String summary(Collection<String> values) {
        List<String> names = new ArrayList<>();
        for (String value : values) names.add(value.startsWith("role:") ? "Role · " + value.substring(5) : value.substring(5));
        return names.isEmpty() ? "Unassigned" : String.join(", ", names);
    }

    private void choose(String id, boolean saved) {
        card = id;
        original = client.current(id);
        selection.clear();
        selection.addAll(original);
        selection.retainAll(choices);
        saving = false;
        draw(saved);
    }

    private void draw(boolean saved) {
        heading(label(card), (saved ? "Saved · " : "Currently assigned · ") + summary(original));
        if (selection.size() > 1) {
            row(R.drawable.dayside_ic_shield, "Shared card",
                    "Everyone selected must qualify to use a protected action.", null);
        }
        for (String option : choices) {
            boolean role = option.startsWith("role:");
            boolean selected = selection.contains(option);
            String title = option.substring(5);
            ListItem item = new ListItem(this,theme).headline(title)
                    .leadingIcon(role ? R.drawable.dayside_ic_shield : R.drawable.dayside_ic_person)
                    .supporting(role ? "Household role" : "Person",1)
                    .trailingText(selected ? "✓" : "○")
                    .describe(title + (role ? ", role" : ", person") + (selected ? ", selected" : ", not selected"))
                    .onClick(() -> {
                        if (!selection.remove(option)) {
                            if (role) selection.clear();
                            else selection.removeIf(s -> s.startsWith("role:"));
                            selection.add(option);
                        }
                        draw(false);
                    });
            item.setSelected(selected);
            page.addView(item);
        }
        if (!selection.isEmpty() && !selection.equals(new HashSet<>(original))) {
            primary("Review changes", this::review);
        }
        secondary("Close", this::finish, false);
    }

    private void review() {
        heading("Change assignment?", label(card));
        row(R.drawable.dayside_ic_key, "Current", summary(original), null);
        row(R.drawable.dayside_ic_person, "New assignment", summary(selection), null);
        primary("Confirm with biometrics", this::save);
        secondary("Back", () -> draw(false), false);
    }

    private void save() {
        if (saving) return;
        saving = true;
        List<String> owners = new ArrayList<>(selection);
        heading("Confirm assignment", "Waiting for confirmation…");
        worker.execute(() -> {
            try {
                client.assign(card,owners);
                runOnUiThread(() -> { if (live && !isFinishing()) load(true); });
            } catch (Exception failed) { failure(true); }
        });
    }

    private void failure(boolean afterSave) {
        runOnUiThread(() -> {
            if (!live || isFinishing()) return;
            heading(afterSave ? "Change unconfirmed" : "Assignments unavailable", afterSave
                    ? "Reload the current assignment before making another change."
                    : "Connect to home over HTTPS with a phone authorized to manage OTP cards.");
            primary("Reload", () -> load(false));
            secondary("Close", this::finish, false);
        });
    }

    @Override protected void onDestroy() {
        live = false;
        worker.shutdownNow();
        super.onDestroy();
    }
}
