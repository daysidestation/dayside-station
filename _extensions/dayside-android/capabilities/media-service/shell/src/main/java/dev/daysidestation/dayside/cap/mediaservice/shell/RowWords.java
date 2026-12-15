package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.text.TextUtils;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * A list row's words in a box of fixed height (phone 370): the title at two lines at most, then the description in
 * as many lines as are left (ItemPage.descriptionLines), both cut with an ellipsis. The box never grows.
 */
final class RowWords extends LinearLayout {
    private final TextView title, description;
    private final int boxPx;

    RowWords(Context context, TextView title, TextView description, int boxPx) {
        super(context);
        setOrientation(VERTICAL);
        this.title = title;
        this.description = description;
        this.boxPx = boxPx;
        title.setMaxLines(ItemPage.ROW_TITLE_LINES);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setIncludeFontPadding(false);
        description.setEllipsize(TextUtils.TruncateAt.END);
        description.setIncludeFontPadding(false);
        addView(title);
        addView(description);
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int exact = MeasureSpec.makeMeasureSpec(boxPx, MeasureSpec.EXACTLY);
        title.measure(getChildMeasureSpec(widthSpec, getPaddingLeft() + getPaddingRight(), LayoutParams.MATCH_PARENT),
                MeasureSpec.makeMeasureSpec(boxPx, MeasureSpec.AT_MOST));
        int lines = description.getText().length() == 0 ? 0
                : ItemPage.descriptionLines(boxPx, title.getMeasuredHeight(), description.getLineHeight());
        int vis = lines == 0 ? View.GONE : View.VISIBLE;
        if (description.getVisibility() != vis) description.setVisibility(vis);
        if (lines > 0 && description.getMaxLines() != lines) description.setMaxLines(lines);
        super.onMeasure(widthSpec, exact);
    }
}
