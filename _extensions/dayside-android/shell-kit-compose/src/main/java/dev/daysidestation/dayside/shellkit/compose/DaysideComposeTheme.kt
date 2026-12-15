package dev.daysidestation.dayside.shellkit.compose

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.DeviceFontFamilyName
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import dev.daysidestation.dayside.shellkit.DaysideTheme
import dev.daysidestation.dayside.shellkit.R
import dev.daysidestation.dayside.shellkit.ThemeColors
import dev.daysidestation.dayside.shellkit.WindowClass

/**
 * The Dayside theme for a Compose screen: MaterialTheme with the colour scheme, type and
 * shapes of [DaysideTheme], plus the Dayside roles M3 has no slot for ([Dayside.colors]),
 * the seven type roles ([Dayside.type]) and the window class ([Dayside.windowClass]).
 *
 * [theme] defaults to [DaysideTheme.of] the composition's context, read again when the
 * configuration changes, so dark mode, a device file's `theme:` seeds and `theme.mode`
 * (through [DaysideTheme.wrap] in the activity) apply exactly as they do to the Views.
 * A screen about one piece of media passes `theme.withAccent(cover)`.
 */
@Composable
fun DaysideComposeTheme(
    theme: DaysideTheme? = null,
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val resolved = theme ?: remember(context, configuration) { DaysideTheme.of(context) }
    val density = LocalDensity.current.density
    val familyName = remember(context) { context.getString(R.string.dayside_font_family) }
    val type = remember(resolved, familyName) { DaysideTypeScale(resolved, familyName) }
    val windowClass = WindowClass.of(configuration.screenWidthDp)
    MaterialTheme(
        colorScheme = remember(resolved) { DaysideTokens.colorScheme(resolved.colors) },
        typography = remember(type) { type.typography() },
        shapes = remember(resolved, density) {
            DaysideTokens.shapes(
                resolved.radius(DaysideTheme.Radius.SMALL) / density,
                resolved.radius(DaysideTheme.Radius.MEDIUM) / density,
                resolved.radius(DaysideTheme.Radius.LARGE) / density,
            )
        },
    ) {
        CompositionLocalProvider(
            LocalDaysideTheme provides resolved,
            LocalDaysideColors provides remember(resolved) { DaysideColors(resolved.colors) },
            LocalDaysideType provides type,
            LocalWindowClass provides windowClass,
            content = content,
        )
    }
}

/** What a Dayside Compose screen reads, as `MaterialTheme` is read. */
object Dayside {
    /** The View-side theme object, for a value only it has. */
    val theme: DaysideTheme
        @Composable @ReadOnlyComposable get() = LocalDaysideTheme.current

    /** Every Dayside colour, including the roles M3 has no slot for. */
    val colors: DaysideColors
        @Composable @ReadOnlyComposable get() = LocalDaysideColors.current

    /** The seven type roles of [DaysideTheme.Type]. */
    val type: DaysideTypeScale
        @Composable @ReadOnlyComposable get() = LocalDaysideType.current

    /** The window class of the composition's window, read on every configuration change. */
    val windowClass: WindowClass
        @Composable @ReadOnlyComposable get() = LocalWindowClass.current
}

/** [ThemeColors] as Compose colours, every role by its View name. */
@Immutable
class DaysideColors(val source: ThemeColors) {
    val dark: Boolean get() = source.dark
    val background = Color(source.background)
    val surface = Color(source.surface)
    val surfaceVariant = Color(source.surfaceVariant)
    val surfaceContainer = Color(source.surfaceContainer)
    val surfaceContainerHigh = Color(source.surfaceContainerHigh)
    val tile = Color(source.tile)
    val ink = Color(source.ink)
    val inkMuted = Color(source.inkMuted)
    val outline = Color(source.outline)
    val primary = Color(source.primary)
    val onPrimary = Color(source.onPrimary)
    val secondary = Color(source.secondary)
    val onSecondary = Color(source.onSecondary)
    val danger = Color(source.danger)
    val attention = Color(source.attention)
    val attentionContainer = Color(source.attentionContainer)
    val disabled = Color(source.disabled)
    val ripple = Color(source.ripple)
    val scrim = Color(source.scrim)
    val track = Color(source.track)
    val trackBuffered = Color(source.trackBuffered)
}

/**
 * The seven [DaysideTheme.Type] roles as text styles, in the household font at the sizes
 * the Views read (`dayside_type_*`). Metrics follow a TextView's: the font's own line
 * height, font padding included, no letter spacing, so a line of text sits where the View
 * puts it. The family is the system family named by `dayside_font_family`, with its real
 * bold face: a family made from one Typeface draws FontWeight.Bold in the regular face.
 */
@Immutable
class DaysideTypeScale(theme: DaysideTheme, familyName: String) {
    val family: FontFamily = FontFamily(
        Font(DeviceFontFamilyName(familyName), FontWeight.Normal),
        Font(DeviceFontFamilyName(familyName), FontWeight.Bold),
    )
    val numeral = style(theme, DaysideTheme.Type.NUMERAL)
    val display = style(theme, DaysideTheme.Type.DISPLAY)
    val headline = style(theme, DaysideTheme.Type.HEADLINE)
    val title = style(theme, DaysideTheme.Type.TITLE)
    val body = style(theme, DaysideTheme.Type.BODY)
    val label = style(theme, DaysideTheme.Type.LABEL)
    val caption = style(theme, DaysideTheme.Type.CAPTION)

    /** [role] in bold, as `DaysideTheme.style(view, role, color, true)`. */
    fun bold(role: TextStyle): TextStyle = role.copy(fontWeight = FontWeight.Bold)

    /**
     * M3's fifteen slots from the seven roles, for the stock components: display from
     * NUMERAL and DISPLAY, headline from DISPLAY and HEADLINE, title from TITLE, BODY and
     * LABEL in bold, body from BODY, LABEL and CAPTION, label (buttons, chips) from LABEL and
     * CAPTION in bold as Buttons draws them.
     */
    fun typography(): Typography = Typography(
        displayLarge = numeral,
        displayMedium = numeral,
        displaySmall = display,
        headlineLarge = display,
        headlineMedium = headline,
        headlineSmall = headline,
        titleLarge = title,
        titleMedium = bold(body),
        titleSmall = bold(label),
        bodyLarge = body,
        bodyMedium = label,
        bodySmall = caption,
        labelLarge = bold(label),
        labelMedium = bold(caption),
        labelSmall = caption,
    )

    private fun style(theme: DaysideTheme, role: DaysideTheme.Type) = TextStyle(
        fontFamily = family,
        fontWeight = FontWeight.Normal,
        fontSize = theme.size(role).sp,
        letterSpacing = 0.sp,
        platformStyle = PlatformTextStyle(includeFontPadding = true),
    )
}

private val LocalDaysideTheme = staticCompositionLocalOf<DaysideTheme> {
    error("Dayside.theme read outside DaysideComposeTheme")
}
private val LocalDaysideColors = staticCompositionLocalOf<DaysideColors> {
    error("Dayside.colors read outside DaysideComposeTheme")
}
private val LocalDaysideType = staticCompositionLocalOf<DaysideTypeScale> {
    error("Dayside.type read outside DaysideComposeTheme")
}
private val LocalWindowClass = staticCompositionLocalOf { WindowClass.COMPACT }
