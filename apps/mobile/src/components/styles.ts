import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import type { SemanticTokens } from '@runsphere/ui';
import { radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';

export const createAppStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.background.canvas },
    content: { padding: 18, paddingBottom: 118 },
    onboardingContent: { padding: space.xl, paddingBottom: space.xxxl },
    // Fills the screen so the welcome actions can sit at the bottom.
    welcomeContent: { flexGrow: 1, paddingBottom: space.lg },
    flexCopy: { flex: 1 },
    // Off-screen live region: a screen reader speaks it, sighted users
    // read the same information from the cards themselves.
    visuallyHidden: { color: t.text.secondary, fontSize: 1, height: 1, opacity: 0, width: 1 },
    loading: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 30 },
    modalBackdrop: {
      backgroundColor: t.scrim.strong,
      flexGrow: 1,
      justifyContent: 'center',
      padding: space.xl
    },
    eyebrow: { color: t.text.accent, fontSize: 11, fontWeight: '700', letterSpacing: 1.2 },
    teal: { color: t.status.success },
    lead: { color: t.text.secondary, fontSize: 15, lineHeight: 23, marginBottom: 18 },
    onboardingTitle: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -1.3,
      lineHeight: 38,
      marginBottom: 14
    },
    errorText: {
      color: t.text.danger,
      fontSize: 14,
      fontWeight: '700',
      lineHeight: 20,
      marginTop: space.lg
    },

    /* ---------------------------------------------------------------- *
     * Generic surfaces
     * ---------------------------------------------------------------- */

    /** The default container. Every panel in the app is one of these. */
    card: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      marginBottom: space.md,
      padding: space.lg
    },
    cardRow: { alignItems: 'center', flexDirection: 'row', gap: space.md },
    // An empty section: one line and at most one action, never bare grey text.
    emptyCard: { alignItems: 'flex-start', gap: space.md, marginBottom: 0 },
    emptyCardText: { color: t.text.secondary, fontSize: 15, lineHeight: 22 },
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: space.md
    },
    cardTitle: { color: t.text.primary, fontSize: 15, fontWeight: '700' },
    divider: { backgroundColor: t.border.subtle, height: 1, marginVertical: space.md },
    /**
     * A tinted square holding one glyph. The tint is passed per use so a card
     * can carry its own meaning (streak amber, zone violet, rival coral)
     * without the sheet enumerating every combination.
     */
    iconChip: {
      alignItems: 'center',
      borderRadius: radius.chip,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    iconChipGlyph: { fontSize: 20 },

    /* ---------------------------------------------------------------- *
     * Screen headers
     * ---------------------------------------------------------------- */

    screenTitle: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.8
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      height: 64,
      justifyContent: 'space-between'
    },
    greeting: { color: t.text.secondary, fontSize: 13, fontWeight: '700' },
    greetingName: {
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.7,
      marginTop: space.xxs
    },
    homeTitle: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -1,
      lineHeight: 32,
      marginTop: 5
    },
    avatar: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: 20,
      borderWidth: 1,
      height: 40,
      justifyContent: 'center',
      overflow: 'hidden',
      width: 40
    },
    avatarText: { color: t.text.primary, fontSize: 14, fontWeight: '700' },
    /** Trailing controls in a dashboard header: notifications, then avatar. */
    headerActions: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    headerButton: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: 20,
      borderWidth: 1,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    headerButtonGlyph: { color: t.text.primary, fontSize: 17 },
    /**
     * Unread marker. A dot rather than a number: the badge is decoration over
     * a button whose accessible name already carries the count.
     */
    headerBadge: {
      backgroundColor: t.action.primary,
      borderColor: t.background.canvas,
      borderRadius: 5,
      borderWidth: 2,
      height: 10,
      position: 'absolute',
      right: 8,
      top: 8,
      width: 10
    },
    /** Tile-scale version of `iconChip`, sized for the 2x2 summary grid. */
    iconChipSmall: {
      alignItems: 'center',
      borderRadius: 10,
      height: 28,
      justifyContent: 'center',
      width: 28
    },
    iconChipSmallGlyph: { fontSize: 14 },
    chevron: { color: t.text.secondary, fontSize: 28, fontWeight: '700' },
    challengeProgress: { gap: 6, marginTop: 14 },

    /* ---------------------------------------------------------------- *
     * Streak + week strip (Home)
     * ---------------------------------------------------------------- */

    streakRow: { alignItems: 'center', flexDirection: 'row', gap: space.md },
    streakNumber: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -1.4,
      lineHeight: 38
    },
    streakLabel: { color: t.text.secondary, fontSize: 12, fontWeight: '700', marginTop: -2 },
    weekRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.lg },
    weekDay: { alignItems: 'center', flex: 1, gap: 6 },
    weekDot: {
      backgroundColor: t.background.surfaceInset,
      borderColor: t.border.subtle,
      borderRadius: radius.sm,
      borderWidth: 1,
      height: 11,
      width: 11
    },
    weekDotFilled: { backgroundColor: t.action.primary, borderColor: t.action.primary },
    weekLabel: { color: t.text.secondary, fontSize: 11, fontWeight: '700' },

    /* ---------------------------------------------------------------- *
     * Stat tiles (Home 2x2 grid, Profile row)
     * ---------------------------------------------------------------- */

    statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    statTile: {
      backgroundColor: t.background.paper,
      borderColor: t.border.paper,
      borderRadius: radius.control,
      borderWidth: 1,
      flexGrow: 1,
      flexBasis: '46%',
      padding: 13
    },
    statTileHead: { alignItems: 'center', flexDirection: 'row', gap: 9 },
    statTileLabel: {
      color: t.text.onPaperMuted,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.4
    },
    statTileValue: {
      fontVariant: ['tabular-nums'],
      color: t.text.onPaper,
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: -0.6,
      marginTop: space.sm
    },
    // Profile's level and Turf cards sit on `surface`, not paper: `onPaperMuted`
    // read ~1.9:1 there in dark. Same colour as before in light.
    statTileSuffix: { color: t.text.secondary, fontSize: 12, fontWeight: '700' },

    /* ---------------------------------------------------------------- *
     * Progress
     * ---------------------------------------------------------------- */

    progressTrack: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.pill,
      height: 7,
      overflow: 'hidden'
    },
    progressFill: { backgroundColor: t.action.primary, borderRadius: radius.pill, height: 7 },
    progressMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 7
    },
    progressMetaText: { color: t.text.secondary, fontSize: 11, fontWeight: '700' },

    /* ---------------------------------------------------------------- *
     * Chips, pills, segmented controls
     * ---------------------------------------------------------------- */

    pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pill: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.pill,
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 14
    },
    pillActive: { backgroundColor: t.action.primary },
    pillText: { color: t.text.secondary, fontSize: 12, fontWeight: '700' },
    pillTextActive: { color: t.text.onAccent },
    /** Two-or-three-way switch inside a recessed track (Challenges, Social). */
    segmented: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.pill,
      flexDirection: 'row',
      gap: space.xs,
      marginBottom: 14,
      padding: space.xs
    },
    segment: {
      alignItems: 'center',
      borderRadius: radius.pill,
      flex: 1,
      justifyContent: 'center',
      minHeight: 36
    },
    segmentActive: { backgroundColor: t.action.primary },
    // Settings rows space their own content, so a choice or chip row inside
    // one drops its trailing margin. Each option is sized to its label so
    // "Friends of friends" fits on one line.
    flushBottom: { marginBottom: 0 },
    segmentFit: { flexBasis: 'auto', paddingHorizontal: space.md },
    segmentText: { color: t.text.secondary, fontSize: 13, fontWeight: '700' },
    segmentTextActive: { color: t.text.onAccent },
    filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.md },
    filterChip: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.pill,
      color: t.text.secondary,
      fontSize: 12,
      fontWeight: '700',
      overflow: 'hidden',
      paddingHorizontal: 13,
      paddingVertical: space.sm
    },
    filterChipActive: { backgroundColor: t.action.primary, color: t.text.onAccent },
    /** Neighbourhood picker: a field that opens a wrapping grid of chips. Chips
     * size to their label; `segment` stretches (flex: 1) and looks broken when it wraps. */
    pickerField: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: space.sm,
      minHeight: 52,
      paddingHorizontal: 15
    },
    pickerFieldText: { color: t.text.primary, fontSize: 15 },
    pickerFieldPlaceholder: { color: t.text.secondary, fontSize: 15 },
    areaChip: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.pill,
      borderWidth: 1,
      justifyContent: 'center',
      minHeight: 36,
      paddingHorizontal: 14
    },
    areaChipActive: { backgroundColor: t.action.primary, borderColor: t.action.primary },
    badge: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.pill,
      color: t.action.primary,
      fontSize: 11,
      fontWeight: '700',
      overflow: 'hidden',
      paddingHorizontal: 9,
      paddingVertical: 5
    },
    optionalBadge: { backgroundColor: t.background.surfaceRaised, color: t.text.secondary },
    mvpLabel: {
      alignSelf: 'flex-start',
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.pill,
      color: t.action.primary,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.7,
      marginBottom: space.md,
      overflow: 'hidden',
      paddingHorizontal: 9,
      paddingVertical: 5
    },
    futureLabel: {
      alignSelf: 'flex-start',
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.pill,
      color: t.text.danger,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.7,
      marginBottom: space.md,
      overflow: 'hidden',
      paddingHorizontal: 9,
      paddingVertical: 5
    },

    /* ---------------------------------------------------------------- *
     * Buttons
     * ---------------------------------------------------------------- */

    primaryButton: {
      alignItems: 'center',
      backgroundColor: t.action.primary,
      borderRadius: radius.card,
      flexDirection: 'row',
      gap: space.sm,
      justifyContent: 'center',
      marginTop: space.md,
      minHeight: 54,
      overflow: 'hidden',
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    primaryText: { color: t.text.onAccent, fontSize: 15, fontWeight: '700' },
    // Not `flex: 1`: its zero basis collapses the label in a button that is only
    // as wide as its content.
    primaryCenteredLabel: { flexGrow: 1, flexShrink: 1, textAlign: 'center' },
    primaryArrow: { flexShrink: 0, width: 20 },
    buttonPressed: { opacity: 0.8 },
    buttonDisabled: { backgroundColor: t.action.disabled },
    /**
     * The stop control. White on a deeper red so the label clears AA, and
     * given the height the design asks of the one action that ends a run.
     */
    dangerButton: {
      alignItems: 'center',
      backgroundColor: t.action.danger,
      borderRadius: radius.card,
      justifyContent: 'center',
      marginTop: 10,
      minHeight: 56,
      paddingHorizontal: space.xl
    },
    /** Clips the hold fill to the pill (HoldToConfirmButton). */
    holdButton: { overflow: 'hidden' },
    /** Discard sits well clear of Save, so a slip of the thumb lands on neither. */
    discardLink: { color: t.text.danger, fontSize: 15, fontWeight: '600' },
    /** The fill that grows across a held button; its width is animated. */
    holdFill: {
      backgroundColor: t.scrim.subtle,
      borderRadius: radius.pill,
      bottom: 0,
      left: 0,
      position: 'absolute',
      top: 0
    },
    // The same fill on a plain button (Hold to unlock): accent, faint enough
    // that the label stays readable over it in both themes.
    holdFillNeutral: {
      backgroundColor: t.text.accent,
      borderRadius: radius.pill,
      bottom: 0,
      left: 0,
      opacity: 0.3,
      position: 'absolute',
      top: 0
    },
    holdHint: { color: t.text.secondary, fontSize: 13, marginTop: space.xs, textAlign: 'center' },
    /** Pause on the live run: the control you reach for mid-stride, so bigger than 48. */
    liveControl: { minHeight: 64 },
    dangerText: { color: t.text.onDanger, fontSize: 15, fontWeight: '700', letterSpacing: 0.3 },
    secondaryButton: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      justifyContent: 'center',
      minHeight: 50,
      paddingHorizontal: space.xl
    },
    secondaryText: { color: t.text.primary, fontSize: 15, fontWeight: '700' },
    // The terms prompt: the note sits with the button it explains, and Sign
    // out is a full 48 dp row of its own, well clear of the document rows.
    legalPromptNote: {
      color: t.text.secondary,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: space.md,
      marginTop: space.xl
    },
    legalPromptSignOut: {
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: space.md,
      minHeight: 48
    },
    legalPromptSignOutText: { color: t.text.secondary, fontSize: 15, fontWeight: '600' },
    textButton: {
      color: t.action.primary,
      fontSize: 15,
      fontWeight: '700',
      marginTop: space.xl,
      textAlign: 'center'
    },
    iconButton: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: 20,
      borderWidth: 1,
      color: t.text.primary,
      fontSize: 20,
      height: 40,
      overflow: 'hidden',
      textAlign: 'center',
      textAlignVertical: 'center',
      width: 40
    },

    /* ---------------------------------------------------------------- *
     * Quick actions (Home)
     * ---------------------------------------------------------------- */

    quickActions: { flexDirection: 'row', gap: 10 },
    quickAction: {
      alignItems: 'center',
      borderRadius: radius.control,
      flex: 1,
      gap: space.sm,
      justifyContent: 'center',
      minHeight: 84,
      paddingHorizontal: space.sm,
      paddingVertical: 14
    },
    quickActionText: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
    quickActionIcon: { width: 28, height: 28 },
    quickActionGlyph: { fontSize: 24 },

    /* ---------------------------------------------------------------- *
     * Headers for focused sub-screens
     * ---------------------------------------------------------------- */

    stepHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      height: 58,
      justifyContent: 'space-between',
      marginBottom: space.lg
    },
    prominentBackHeader: { gap: space.md, justifyContent: 'flex-start', marginBottom: space.md },
    backButton: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: 20,
      borderWidth: 1,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    // Keeps a centred title centred when a header has no trailing action.
    backSpacer: { height: 40, width: 40 },
    settingTrail: {
      alignItems: 'center',
      flex: 1,
      flexDirection: 'row',
      gap: space.xs,
      justifyContent: 'flex-end'
    },
    backText: { color: t.text.primary, fontSize: 28, lineHeight: 28 },
    stepText: { color: t.text.secondary, fontSize: 11, fontWeight: '700', letterSpacing: 1.2 },

    /* ---------------------------------------------------------------- *
     * Forms
     * ---------------------------------------------------------------- */

    fieldLabel: {
      color: t.text.secondary,
      fontSize: 13,
      fontWeight: '600',
      marginBottom: space.xs,
      marginTop: space.md
    },
    input: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      color: t.text.primary,
      fontSize: 15,
      minHeight: 52,
      paddingHorizontal: space.lg
    },
    accountInput: {
      backgroundColor: t.background.surfaceInset,
      borderColor: t.border.subtle
    },
    accountFieldError: { color: t.text.danger, fontSize: 14, lineHeight: 20, marginTop: space.xs },
    formPanel: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      padding: space.lg
    },
    formBrand: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.sm,
      marginBottom: space.lg
    },
    formHeading: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.6,
      marginBottom: space.md
    },
    formDivider: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      marginBottom: space.lg,
      marginTop: space.sm
    },
    formDividerLine: { backgroundColor: t.border.subtle, flex: 1, height: 1 },
    formFooter: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
      marginTop: space.sm
    },
    formLinkRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg },
    formLink: { justifyContent: 'center', minHeight: 48 },
    passwordRow: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row'
    },
    passwordInput: { backgroundColor: 'transparent', borderWidth: 0, flex: 1 },
    passwordToggle: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
      minWidth: 48,
      paddingHorizontal: space.md
    },
    /** Rounded search field with a leading glyph (Map). */
    searchField: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.pill,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 10,
      minHeight: 46,
      paddingHorizontal: space.lg
    },
    searchGlyph: { color: t.text.secondary, fontSize: 15 },
    searchInput: { color: t.text.primary, flex: 1, fontSize: 14, padding: 0 },
    legalAgreement: {
      borderTopColor: t.border.subtle,
      borderTopWidth: 1,
      marginTop: space.xl,
      paddingTop: space.sm
    },
    legalLinks: { marginTop: space.sm },
    legalLink: {
      alignItems: 'center',
      borderTopColor: t.border.subtle,
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: space.sm,
      minHeight: 44,
      paddingVertical: space.sm
    },
    legalLinkLabel: { color: t.text.accent, flex: 1, fontSize: 14, fontWeight: '600' },
    checkRow: {
      alignItems: 'center',
      flexDirection: 'row',
      minHeight: 48,
      paddingVertical: space.sm
    },
    checkbox: {
      alignItems: 'center',
      borderColor: t.text.secondary,
      borderRadius: radius.sm,
      borderWidth: 2,
      height: 22,
      justifyContent: 'center',
      marginRight: 10,
      width: 22
    },
    checkboxChecked: { backgroundColor: t.action.primary, borderColor: t.action.primary },
    checkMark: { color: t.text.onAccent, fontWeight: '700' },
    checkCopy: { color: t.text.primary, flex: 1, fontSize: 15, lineHeight: 21 },
    choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: space.lg },
    choice: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexGrow: 1,
      minHeight: 82,
      minWidth: '30%',
      padding: 14
    },
    choiceSelected: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.action.primary,
      borderWidth: 2
    },
    choiceTitle: { color: t.text.primary, fontSize: 17, fontWeight: '700', marginBottom: 5 },
    stepperRow: { alignItems: 'center', flexDirection: 'row', gap: 14, marginBottom: space.xs },
    stepperValue: {
      fontVariant: ['tabular-nums'],
      color: t.text.primary,
      flex: 1,
      fontSize: 24,
      fontWeight: '700',
      textAlign: 'center'
    },

    /* ---------------------------------------------------------------- *
     * Onboarding hero
     * ---------------------------------------------------------------- */

    hero: {
      backgroundColor: t.background.surfaceRaised,
      height: 234,
      marginHorizontal: -18,
      marginTop: -18,
      marginBottom: 24,
      overflow: 'hidden'
    },
    orbitOne: {
      borderColor: t.action.primary + '55',
      borderRadius: 160,
      borderWidth: 1,
      height: 290,
      left: -55,
      position: 'absolute',
      top: -70,
      width: 290
    },
    orbitTwo: {
      borderColor: t.action.primary + '55',
      borderRadius: 110,
      borderWidth: 1,
      bottom: -55,
      height: 200,
      position: 'absolute',
      right: -45,
      width: 200
    },
    heroPin: { color: t.action.primary, fontSize: 40, left: '54%', position: 'absolute', top: 102 },

    /* ---------------------------------------------------------------- *
     * Splash (first launch)
     * ---------------------------------------------------------------- */

    wordmark: {
      color: t.text.primary,
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: 0.5
    },

    /* ---------------------------------------------------------------- *
     * Rows and list items
     * ---------------------------------------------------------------- */

    permissionCard: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      marginBottom: 10,
      minHeight: 78,
      padding: 14
    },
    permissionIcon: { color: t.status.success, fontSize: 24, marginRight: space.md },
    rowTitle: { color: t.text.primary, fontSize: 15, fontWeight: '700' },
    rowDetail: { color: t.text.secondary, fontSize: 12, lineHeight: 17, marginTop: 3 },
    privacyRow: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      marginTop: space.xs,
      minHeight: 80,
      padding: 14
    },
    privateNote: { color: t.text.secondary, fontSize: 12, lineHeight: 18, marginTop: 10 },
    contactRow: {
      alignItems: 'center',
      borderBottomColor: t.border.subtle,
      borderBottomWidth: 1,
      flexDirection: 'row',
      minHeight: 58,
      paddingHorizontal: 15
    },
    friendSearch: { gap: space.sm, marginBottom: space.md },
    friendSearchField: { borderRadius: radius.card, minHeight: 50, paddingRight: space.xs },
    clearSearch: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    runnerResults: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderWidth: 1,
      borderRadius: radius.card
    },
    friendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      columnGap: space.md,
      rowGap: space.xs,
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    friendDivider: { borderTopWidth: 1, borderTopColor: t.border.subtle },
    runnerResult: {
      flexGrow: 1,
      flexBasis: 158,
      flexDirection: 'row',
      gap: space.md,
      alignItems: 'center',
      minHeight: 48
    },
    friendInviteButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingHorizontal: space.lg,
      minHeight: 44
    },
    inviteLabel: { color: t.text.accent, fontSize: 14, fontWeight: '600', flexShrink: 1 },
    friendRequestActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
      marginTop: space.sm
    },
    friendRequestAccept: { borderRadius: radius.control, marginTop: 0, minHeight: 44 },
    friendRowAction: { justifyContent: 'center', minHeight: 48, paddingHorizontal: space.xs },
    moreButton: { alignItems: 'center', minWidth: 48 },
    friendEmpty: { color: t.text.secondary, fontSize: 14, padding: space.lg, paddingTop: space.sm },
    reportReason: {
      borderTopColor: t.border.subtle,
      borderTopWidth: 1,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm
    },
    reportInSheet: { paddingHorizontal: 0, minHeight: 48 },
    reportCancel: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
      marginTop: space.sm,
      marginBottom: space.sm,
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.control
    },

    /* ---------------------------------------------------------------- *
     * Leaderboards
     * ---------------------------------------------------------------- */

    leaderRow: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.chip,
      flexDirection: 'row',
      gap: 10,
      marginBottom: space.sm,
      paddingHorizontal: space.md,
      paddingVertical: 10
    },
    leaderRowSelf: { backgroundColor: t.action.primary + '1F' },
    leaderRank: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderRadius: 11,
      height: 22,
      justifyContent: 'center',
      width: 22
    },
    leaderRankText: {
      fontVariant: ['tabular-nums'],
      color: t.text.secondary,
      fontSize: 11,
      fontWeight: '700'
    },
    leaderName: { color: t.text.primary, flex: 1, fontSize: 14, fontWeight: '700' },
    leaderScore: {
      fontVariant: ['tabular-nums'],
      color: t.action.primary,
      fontSize: 14,
      fontWeight: '700'
    },

    /* ---------------------------------------------------------------- *
     * Notices
     * ---------------------------------------------------------------- */

    notice: {
      alignItems: 'flex-start',
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.control,
      flexDirection: 'row',
      marginBottom: space.md,
      padding: 14
    },
    warningNotice: { backgroundColor: t.background.surfaceRaised },
    noticeIcon: { color: t.status.success, fontSize: 15, fontWeight: '700', marginRight: 11 },
    noticeTitle: { color: t.text.primary, fontSize: 13, fontWeight: '700' },
    noticeCopy: { color: t.text.secondary, fontSize: 12, lineHeight: 17, marginTop: 3 },
    safetyFooter: {
      color: t.text.secondary,
      fontSize: 12,
      lineHeight: 17,
      marginBottom: 10,
      textAlign: 'center'
    },
    centeredState: {
      flex: 1,
      justifyContent: 'center',
      minHeight: 500,
      paddingHorizontal: space.xs
    },
    comingSoon: { flex: 1, justifyContent: 'center', minHeight: 480, paddingHorizontal: space.xl },
    comingSoonTitle: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      marginTop: space.sm
    },
    comingSoonCopy: { color: t.text.secondary, fontSize: 15, lineHeight: 23, marginTop: 14 },

    /* ---------------------------------------------------------------- *
     * Stats + sections
     * ---------------------------------------------------------------- */

    cardTopline: { flexDirection: 'row', justifyContent: 'space-between' },
    stat: { flex: 1 },
    statLabel: { color: t.text.secondary, fontSize: 11, fontWeight: '700', letterSpacing: 0.9 },
    statValueLine: { alignItems: 'baseline', flexDirection: 'row', marginTop: 5 },
    statValue: {
      fontVariant: ['tabular-nums'],
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.6
    },
    statSuffix: { color: t.text.secondary, fontSize: 12, fontWeight: '700', marginLeft: 3 },
    statDetail: { color: t.status.success, fontSize: 11, fontWeight: '700', marginTop: 5 },
    metricCell: { alignItems: 'center', flex: 1, paddingHorizontal: 6 },
    metricCellValue: {
      fontVariant: ['tabular-nums'],
      color: t.text.primary,
      fontSize: 20,
      fontWeight: '700',
      textAlign: 'center',
      letterSpacing: -0.5
    },
    metricCellLabel: {
      color: t.text.secondary,
      fontSize: 11,
      fontWeight: '700',
      marginTop: space.xs,
      textAlign: 'center'
    },
    /** The guided tour (M9 9.23): spotlight ring, speech bubble and its buttons. */
    tourRing: { borderWidth: 3, position: 'absolute' },
    tourBubble: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      left: 16,
      paddingHorizontal: space.xl,
      paddingTop: space.lg,
      paddingBottom: space.sm,
      position: 'absolute',
      right: 16
    },
    tourBubbleRow: { alignItems: 'center', flexDirection: 'row', gap: space.sm },
    tourBubbleTitle: { color: t.text.primary, fontSize: 20, fontWeight: '700', lineHeight: 26 },
    tourBubbleBody: { color: t.text.secondary, fontSize: 15, lineHeight: 22, marginTop: space.md },
    tourPendingCopy: { color: 'transparent' },
    tourButtons: {
      borderTopColor: t.border.subtle,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: space.lg,
      paddingTop: space.xs
    },
    tourButton: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
    tourButtonLabel: { color: t.action.primary, fontSize: 15, fontWeight: '600' },
    tourButtonOff: { opacity: 0.4 },
    tourNext: { fontWeight: '700' },
    /** The run detail overlay (M9 9.16): its drag-to-close header and body. */
    runDetailHeader: {
      backgroundColor: t.background.canvas,
      borderBottomColor: t.border.subtle,
      borderBottomWidth: 1,
      paddingBottom: space.sm,
      paddingHorizontal: space.lg,
      paddingTop: space.sm
    },
    runDetailGrabber: {
      alignSelf: 'center',
      backgroundColor: t.border.subtle,
      borderRadius: 3,
      height: 5,
      marginBottom: space.sm,
      width: 40
    },
    runDetailHeading: { alignItems: 'center', flexDirection: 'row', gap: space.md },
    runDetailClose: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.pill,
      borderWidth: 1,
      height: 48,
      justifyContent: 'center',
      width: 48
    },
    runDetailBody: { gap: space.lg, padding: space.lg },
    runDetailRouteArea: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.card,
      justifyContent: 'center',
      overflow: 'hidden'
    },
    runDetailThumbnail: {
      alignItems: 'center',
      bottom: 0,
      justifyContent: 'center',
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0
    },
    runDetailMapLayer: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    runResultCard: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      padding: 14
    },
    runStatGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md },
    runStatCell: { alignItems: 'center', flexGrow: 1 },
    runStatDivider: { borderLeftColor: t.border.subtle, borderLeftWidth: 1 },
    runStatValue: { fontSize: 24 },
    runStatUnit: { fontSize: 15, letterSpacing: 0 },
    runStatLabel: { fontSize: 14, fontWeight: '500' },
    runStatNote: {
      color: t.text.secondary,
      width: '100%',
      textAlign: 'center',
      fontSize: 13,
      paddingHorizontal: space.md,
      paddingVertical: space.sm
    },
    resultPage: { gap: space.lg },
    resultHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    resultTitle: {
      color: t.text.primary,
      fontWeight: '700',
      fontSize: 24,
      letterSpacing: -0.6,
      flex: 1
    },
    resultAction: { justifyContent: 'center', alignItems: 'center', minHeight: 48, minWidth: 48 },
    resultActionText: { color: t.text.accent, fontSize: 15, fontWeight: '700' },
    resultCopy: { color: t.text.secondary, fontSize: 14, lineHeight: 20 },
    /** Reaches the screen's edges by cancelling the shell's padding. */
    resultMap: { height: 340, marginHorizontal: -space.xl, marginTop: -space.xl },
    resultClose: { left: space.md, position: 'absolute', top: space.md },
    /** The results sheet, over the map's bottom edge. */
    resultSheet: {
      backgroundColor: t.background.canvas,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      marginHorizontal: -space.xl,
      marginTop: -SHEET_OVERLAP - space.lg,
      paddingHorizontal: space.xl,
      paddingTop: space.xl
    },
    splitBarTrack: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.pill,
      flex: 1,
      height: 8,
      marginHorizontal: 10,
      overflow: 'hidden'
    },
    splitBar: { backgroundColor: t.text.accent, borderRadius: radius.pill, height: 8 },
    runAnalysisCard: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      padding: space.md
    },
    runSectionTitle: { color: t.text.primary, fontSize: 17, fontWeight: '700' },
    runAnalysisDivider: { borderTopColor: t.border.subtle, borderTopWidth: 1 },
    runDetailActions: { gap: space.sm },
    runDetailShare: { borderRadius: radius.control, marginTop: 0 },
    runDetailReplay: { borderRadius: radius.control },
    runDeleteArea: { borderTopColor: t.border.subtle, borderTopWidth: 1, paddingTop: space.sm },
    runDeleteAction: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 48 },
    runDeleteText: { color: t.text.danger, fontSize: 14, fontWeight: '600' },
    chartHeader: {
      alignItems: 'baseline',
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: space.md,
      rowGap: space.xs,
      justifyContent: 'space-between',
      marginBottom: space.md
    },
    /** A run in the profile run log (M9 9.15): route line left, numbers right. */
    runCard: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      marginBottom: space.sm,
      padding: space.md
    },
    runThumb: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.control,
      height: 64,
      width: 64
    },
    runCardWhen: { color: t.text.secondary, fontSize: 12, fontWeight: '700' },
    runCardStats: { color: t.text.primary, fontSize: 15, fontWeight: '700', marginTop: space.xxs },
    runCardMeta: { color: t.text.secondary, fontSize: 12, marginTop: space.xxs },
    runWeekTitle: {
      color: t.text.secondary,
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.5,
      marginBottom: space.sm,
      marginTop: 14
    },
    /** One km split on the run result (M9 9.12): label left, pace and climb right. */
    splitRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      rowGap: space.xs,
      justifyContent: 'space-between',
      paddingVertical: space.sm
    },
    splitLabel: { color: t.text.primary, fontSize: 14, fontWeight: '700' },
    splitValue: { color: t.text.secondary, fontSize: 14, fontVariant: ['tabular-nums'] },
    sectionHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: space.md,
      marginTop: 22
    },
    sectionTitle: { color: t.text.primary, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
    link: { color: t.action.primary, fontSize: 13, fontWeight: '700' },
    muted: { color: t.text.secondary, fontSize: 13 },

    /* ---------------------------------------------------------------- *
     * Profile
     * ---------------------------------------------------------------- */

    // The Profile overview: one gap between every section, so the rhythm
    // doesn't depend on which sections happen to carry their own margins.
    profileStack: { gap: space.xxl },
    profileSection: { gap: space.md },
    sectionHeaderFlush: { marginBottom: 0, marginTop: 0 },
    profileHeaderFlush: { marginBottom: 0 },
    profileHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      marginBottom: space.lg
    },
    profileIdentityCopy: { flex: 1, minWidth: 0 },
    profileIdentityName: { marginTop: 0 },
    profileIdentityAvatar: {
      borderWidth: 0,
      backgroundColor: t.zone.ownedFill,
      overflow: 'hidden',
      borderRadius: 32,
      height: 64,
      width: 64
    },
    profileHandle: {
      color: t.text.secondary,
      fontSize: 14,
      fontWeight: '700',
      marginTop: space.xxs
    },
    bigAvatar: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.action.primary,
      borderRadius: 44,
      borderWidth: 2,
      height: 88,
      justifyContent: 'center',
      width: 88
    },
    bigAvatarText: { color: t.text.primary, fontSize: 28, fontWeight: '700' },
    runnerIdentity: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      paddingTop: space.xs,
      paddingBottom: space.lg
    },
    runnerIdentityText: { flex: 1, gap: space.xs },
    runnerSubtitle: { color: t.text.secondary, fontSize: 13, lineHeight: 18 },
    runnerClose: {
      width: 44,
      height: 44,
      backgroundColor: t.background.surfaceInset,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill
    },
    runnerActions: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: space.sm,
      flexWrap: 'wrap',
      paddingBottom: space.md,
      borderBottomWidth: 1,
      borderBottomColor: t.border.subtle
    },
    runnerStatus: {
      flexDirection: 'row',
      gap: space.xs,
      alignItems: 'center',
      minHeight: 44,
      flexShrink: 1
    },
    runnerStatusText: { color: t.text.secondary, fontSize: 13, fontWeight: '600', flexShrink: 1 },
    runnerAdd: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
      paddingHorizontal: space.md,
      minHeight: 44,
      backgroundColor: t.action.primary,
      borderRadius: radius.control
    },
    runnerAddText: { color: t.text.onAccent, fontWeight: '600', fontSize: 14, flexShrink: 1 },
    runnerReport: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      minHeight: 44,
      paddingHorizontal: space.sm
    },
    runnerFeedback: {
      color: t.text.secondary,
      fontSize: 14,
      lineHeight: 20,
      paddingBottom: space.md
    },
    runnerLoading: { gap: space.md, minHeight: 128, paddingVertical: space.lg },
    runnerAvatar: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.pill,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    pickRunnerHero: { alignItems: 'center', gap: space.xs, paddingBottom: space.lg },
    pickRunnerPortrait: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: 88,
      height: 176,
      justifyContent: 'center',
      width: 176
    },
    pickRunnerInitials: { color: t.text.primary, fontSize: 40, fontWeight: '700' },
    pickRunnerName: {
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      marginTop: space.sm
    },
    pickRunnerRole: { color: t.text.secondary, fontSize: 15 },
    pickRunnerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pickRunnerTile: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 2,
      flexBasis: '30%',
      flexGrow: 1,
      gap: space.xs,
      paddingVertical: space.md
    },
    pickRunnerTileSelected: { borderColor: t.border.focus },
    pickRunnerTileName: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    pickRunnerCheck: {
      alignItems: 'center',
      backgroundColor: t.action.primary,
      borderRadius: radius.pill,
      height: 24,
      justifyContent: 'center',
      position: 'absolute',
      right: 6,
      top: 6,
      width: 24
    },
    pickRunnerInitialsButton: {
      alignItems: 'center',
      justifyContent: 'center',
      marginVertical: space.sm,
      minHeight: 48
    },
    pickRunnerNotice: {
      color: t.text.primary,
      fontSize: 14,
      paddingBottom: space.md,
      textAlign: 'center'
    },
    runnerAvatarLarge: { width: 60, height: 60 },
    runnerAvatarText: { color: t.text.primary, fontSize: 14, fontWeight: '600' },
    runnerAvatarTextLarge: { fontSize: 20 },
    runnerName: { color: t.text.primary, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
    profileName: {
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.6,
      marginTop: space.md
    },
    levelDetail: { color: t.text.secondary, fontSize: 13, fontWeight: '700', marginTop: space.xs },
    profileLevelCard: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      gap: space.md,
      padding: space.lg
    },
    profileLevelHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
      justifyContent: 'space-between'
    },
    profileStats: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      marginBottom: space.lg,
      paddingVertical: 14
    },
    profileStat: { alignItems: 'center', flex: 1 },
    profileStatValue: {
      fontVariant: ['tabular-nums'],
      color: t.text.primary,
      fontSize: 20,
      fontWeight: '700'
    },
    profileStatLabel: {
      color: t.text.secondary,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.7,
      marginTop: space.xs,
      textAlign: 'center'
    },
    /** Achievement medallion: a tinted rounded square with a glyph. */
    tierBadge: {
      alignItems: 'center',
      borderRadius: 20,
      height: 64,
      justifyContent: 'center',
      width: 64
    },
    tierBadgeGlyph: { color: t.text.accent, fontSize: 28 },
    achievementArt: { height: 56, width: 56 },
    achievementList: { gap: space.sm, marginBottom: space.md },
    achievementSummary: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      gap: space.md,
      padding: space.lg
    },
    achievementCard: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.sm,
      padding: space.md
    },
    achievementCheck: {
      alignItems: 'center',
      backgroundColor: t.action.selected,
      borderRadius: radius.pill,
      height: 28,
      justifyContent: 'center',
      width: 28
    },
    /** The achievement strip: evenly divided cells, each a medallion and a name. */
    achievementRow: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.lg,
      overflow: 'hidden',
      padding: space.lg
    },
    achievementCopy: { flex: 1, gap: space.xs },
    achievementTitle: { color: t.text.primary, fontSize: 17, fontWeight: '700' },
    achievementCount: { color: t.text.secondary, fontSize: 14, marginBottom: space.xs },

    /* ---------------------------------------------------------------- *
     * Settings
     * ---------------------------------------------------------------- */

    /** "Show more" on the run log, with a spinner beside it while the next page loads. */
    runLoadMore: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm
    },
    safetyScreenTitle: { color: t.text.primary, fontSize: 24, fontWeight: '600', flexShrink: 1 },
    safetyBody: { color: t.text.secondary, fontSize: 15, lineHeight: 23, marginBottom: space.xl },
    safetyFieldLabel: {
      color: t.text.primary,
      fontSize: 15,
      fontWeight: '500',
      marginTop: space.lg,
      marginBottom: space.sm
    },
    connectionButton: {
      minHeight: 44,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.control,
      // 86 fit "Connect" only without a border: the outlined one broke as
      // "Connec / t" on Android.
      minWidth: 96
    },
    connectionButtonOutlined: {
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: t.border.subtle
    },
    connectionButtonText: { fontSize: 14 },
    connectionButtonOutlinedText: { color: t.text.primary },
    connectionRow: { flexDirection: 'row', alignItems: 'center', padding: space.lg, gap: space.md },
    connectionCopy: { flex: 1 },
    connectionDescription: {
      color: t.text.secondary,
      fontSize: 12,
      lineHeight: 17,
      marginTop: space.xs
    },
    connectionStatus: { color: t.text.secondary, fontSize: 12, lineHeight: 17, marginTop: 6 },
    connectionSection: {
      color: t.text.secondary,
      fontSize: 15,
      fontWeight: '700',
      marginBottom: space.md,
      marginTop: space.md
    },
    settingsGroup: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      marginBottom: space.lg,
      overflow: 'hidden'
    },
    settingsTitle: {
      color: t.text.primary,
      fontSize: 15,
      fontWeight: '700',
      paddingHorizontal: space.lg,
      paddingTop: space.lg
    },
    appearanceBody: { padding: space.lg, paddingTop: space.md },
    appearanceTrack: { borderRadius: radius.control, marginBottom: 0 },
    appearanceOption: { borderRadius: radius.chip, minHeight: 44, paddingHorizontal: space.xs },
    appearanceLabel: { textAlign: 'center' },
    appearanceSelected: { backgroundColor: t.action.selected },
    appearanceSelectedLabel: { color: t.text.onSelected },
    setting: {
      alignItems: 'center',
      borderBottomColor: t.border.subtle,
      borderBottomWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      minHeight: 54,
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    settingDisabled: { opacity: 0.55 },
    settingValue: {
      color: t.text.secondary,
      fontSize: 13,
      flexShrink: 1,
      fontWeight: '700',
      marginLeft: space.md,
      textAlign: 'right'
    },
    settingsHint: {
      color: t.text.secondary,
      fontSize: 12,
      lineHeight: 17,
      paddingBottom: space.md,
      paddingHorizontal: 15,
      paddingTop: 7
    },
    settingStack: { padding: 15 },
    // A stacked row (label, then a control under it) with the same edges and
    // divider as a one-line setting, so a card reads as one list instead of
    // rows that drift a pixel and blocks with or without lines between them.
    settingBlock: {
      borderBottomColor: t.border.subtle,
      borderBottomWidth: 1,
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    /** A value and arrow that take only the room they need beside a row's text. */
    settingTrailFit: { flex: 0, flexShrink: 1, maxWidth: '50%' },
    /** Keeps a switch or value clear of the text beside it. */
    settingGap: { gap: space.md },
    /** The inbox's empty card sits above the settings with the groups' spacing. */
    notificationsEmpty: { marginBottom: space.lg },
    /** Two fields side by side, as From and Until. */
    fieldPair: { flexDirection: 'row', gap: space.md },
    fieldPairItem: { flex: 1, gap: space.xs },
    destructive: { color: t.text.danger },

    /* ---------------------------------------------------------------- *
     * Activity: preparation, live, results
     * ---------------------------------------------------------------- */

    recordCard: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      marginTop: space.md,
      padding: 18
    },
    recordTitle: {
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.8,
      marginBottom: 10,
      marginTop: 6
    },
    liveScreen: { flex: 1 },
    /** The run's own title bar, floated over the map while the tab bar is hidden. */
    liveTitleBar: {
      alignItems: 'center',
      gap: space.xs,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 12
    },
    liveTitle: {
      color: t.text.primary,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.3
    },
    liveGpsRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
    liveGpsDot: { borderRadius: 4, height: 8, width: 8 },
    liveGpsText: { color: t.text.secondary, fontSize: 12, fontWeight: '700' },
    liveOverlay: {
      backgroundColor: t.background.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      gap: space.sm,
      // Rides up over the map, so its corners show map and not the page.
      marginTop: -SHEET_OVERLAP,
      padding: 18,
      paddingBottom: space.lg
    },
    /** The grab bar on the run panel: drag it down to see the whole map. */
    liveHandleArea: {
      alignItems: 'center',
      marginTop: -space.sm,
      paddingBottom: space.xs,
      paddingTop: space.xxs
    },
    liveHandle: {
      backgroundColor: t.border.strong,
      borderRadius: 3,
      height: 5,
      width: 44
    },
    liveStatus: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.chip,
      padding: space.md
    },
    liveDistance: {
      fontVariant: ['tabular-nums'],
      color: t.text.primary,
      fontSize: 40,
      fontWeight: '700',
      letterSpacing: -2,
      lineHeight: 54,
      marginTop: 24,
      textAlign: 'center'
    },
    provisional: {
      color: t.text.secondary,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.5,
      marginTop: space.sm,
      textAlign: 'center'
    },
    liveStats: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.control,
      flexDirection: 'row',
      alignItems: 'flex-start',
      flexWrap: 'wrap',
      gap: space.md,
      marginTop: space.md,
      padding: 14
    },
    resultStats: {
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.control,
      flexDirection: 'row',
      marginBottom: 10,
      marginTop: space.sm,
      padding: 14
    },
    checkpoint: {
      alignItems: 'center',
      borderBottomColor: t.border.subtle,
      borderBottomWidth: 1,
      flexDirection: 'row',
      minHeight: 62,
      paddingHorizontal: 15
    },
    checkpointNumber: {
      alignItems: 'center',
      backgroundColor: t.action.primary,
      borderRadius: 14,
      color: t.text.onAccent,
      fontSize: 13,
      fontWeight: '700',
      height: 28,
      marginRight: 11,
      overflow: 'hidden',
      textAlign: 'center',
      textAlignVertical: 'center',
      width: 28
    },
    questArt: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.control,
      height: 120,
      marginBottom: 14
    },
    openPill: {
      backgroundColor: t.action.primary,
      borderRadius: radius.pill,
      color: t.text.onAccent,
      fontSize: 11,
      fontWeight: '700',
      overflow: 'hidden',
      paddingHorizontal: 10,
      paddingVertical: 6
    },

    /* ---------------------------------------------------------------- *
     * Route preview + ghost race
     * ---------------------------------------------------------------- */

    routePreviewMap: {
      borderRadius: radius.card,
      height: 250,
      marginBottom: 14,
      overflow: 'hidden'
    },
    routeCardRow: { flexDirection: 'row', gap: 10, paddingBottom: space.xs, paddingRight: 18 },
    routeCard: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      padding: 14,
      width: 216
    },
    routeCardSelected: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.action.primary,
      borderWidth: 2
    },
    routeFactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
    routeName: {
      color: t.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.7,
      marginTop: space.xxs
    },
    routeMeta: { color: t.text.primary, fontSize: 14, fontWeight: '700', marginTop: 5 },
    /** Which of the offered loops is on screen. */
    carouselDots: {
      alignSelf: 'center',
      flexDirection: 'row',
      gap: 6,
      marginBottom: 6,
      marginTop: 14
    },
    carouselDot: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: 4,
      height: 7,
      width: 7
    },
    carouselDotActive: { backgroundColor: t.action.primary, width: 18 },
    /** One published property of a route, as a reason it was offered. */
    reasonRow: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      marginBottom: space.sm,
      minHeight: 56,
      paddingHorizontal: 14
    },
    reasonText: { color: t.text.primary, flex: 1, fontSize: 14, fontWeight: '700' },
    ghostCard: {
      backgroundColor: t.background.surfaceRaised,
      borderRadius: radius.chip,
      borderWidth: 2,
      gap: 3,
      padding: space.md
    },
    ghostHeadline: { fontSize: 15, fontWeight: '700' },
    ghostDetail: { color: t.text.secondary, fontSize: 12, lineHeight: 17 }
  });

/** How far a sheet's rounded top rides up over the map above it. */
export const SHEET_OVERLAP = 28;

export const useAppStyles = () => {
  const { tokens } = useAppTheme();
  return useMemo(() => createAppStyles(tokens), [tokens]);
};
