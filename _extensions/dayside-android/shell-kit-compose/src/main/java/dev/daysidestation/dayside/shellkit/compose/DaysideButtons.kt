package dev.daysidestation.dayside.shellkit.compose

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.daysidestation.dayside.shellkit.Buttons

/*
 * shell-kit's Buttons in Compose, drawn the same: one filled button for a screen's primary
 * action, text buttons for secondary ones, quiet links for what is not the point of the
 * screen. Heights, paddings, type and the 38 % disabled look are Buttons' own constants.
 * The stock M3 buttons (pill shape, 40 dp, M3 type) would not match the View screens, so
 * a Dayside screen uses these.
 */

/** [Buttons.filled]: the accent fill, Radius.SMALL, BODY bold, 52 dp. */
@Composable
fun DaysideFilledButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val c = Dayside.colors
    ButtonFrame(
        label, onClick, modifier.clip(MaterialTheme.shapes.small).background(c.primary),
        enabled, bounded = true, minHeight = Buttons.FILLED_DP.dp, horizontal = DaysideSpace.XL,
        style = Dayside.type.bold(Dayside.type.body), color = c.onPrimary,
    )
}

/** [Buttons.text]: words with no fill, LABEL bold, 48 dp; ink unless [color] says otherwise. */
@Composable
fun DaysideTextButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Dayside.colors.ink,
    enabled: Boolean = true,
) {
    ButtonFrame(
        label, onClick, modifier, enabled, bounded = false, minHeight = Buttons.TEXT_DP.dp,
        horizontal = DaysideSpace.M, style = Dayside.type.bold(Dayside.type.label), color = color,
    )
}

/** [Buttons.quiet]: muted words, LABEL bold, 48 dp. */
@Composable
fun DaysideQuietButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    ButtonFrame(
        label, onClick, modifier, enabled, bounded = false, minHeight = Buttons.TEXT_DP.dp,
        horizontal = DaysideSpace.L, style = Dayside.type.bold(Dayside.type.label),
        color = Dayside.colors.inkMuted,
    )
}

@Composable
private fun ButtonFrame(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier,
    enabled: Boolean,
    bounded: Boolean,
    minHeight: Dp,
    horizontal: Dp,
    style: androidx.compose.ui.text.TextStyle,
    color: Color,
) {
    // The Views' RippleDrawable: the theme's ripple colour; unbounded where the View has no fill.
    val ripple = ripple(bounded = bounded, color = Dayside.colors.ripple)
    Box(
        modifier
            .alpha(if (enabled) 1f else Buttons.DISABLED_ALPHA)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = ripple,
                enabled = enabled,
                role = Role.Button,
                onClick = onClick,
            )
            .heightIn(min = minHeight)
            .padding(horizontal = horizontal),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = style, color = color)
    }
}
