# Web/PWA test catalog

## Running tests

From `web`, after `npm ci` with the CI runtime (Node 22):

```sh
npm test
node --test tests/authGate.test.cjs
```

From the repository root, run the complete Web suite with `npm test --prefix web`.
The root `tests/*.test.cjs` controller suite is separate; CI runs both suites.

## Directory and naming contract

Keep every Web regression file directly in `web/tests/` with the `.test.cjs`
suffix. The npm runner uses the flat `tests/*.test.cjs` glob, and CI invokes
that runner. Tests also rely on relative paths, `__dirname`, and named sibling
files (including references in `sourceTextPortability.test.cjs`). Moving files
into subdirectories would require coordinated changes outside this catalog.

For new tests, use a descriptive lowerCamelCase subsystem/behavior name, such as
`authSessionRuntime.test.cjs`, rather than a release number alone. Add a relative
link under one primary category below, keeping filenames alphabetized within
each category. Use the existing category names; they are documentation groups,
not runner filters. Historical release-prefixed filenames remain stable because
they often cover multiple subsystems and may be referenced elsewhere. Their
placement indicates the main area to start searching, not exclusive coverage.
Use test titles inside a file to locate specific cases.

## Maintaining the catalog

From the repository root (no dependency install required):

```sh
node web/scripts/test-catalog.cjs --write
node web/scripts/test-catalog.cjs --check
node --test web/tests/testCatalog.test.cjs
```

Only lists between `test-catalog` markers are generated. Keep headings,
descriptions, and other human guidance outside those markers. Existing links
supply the primary category; no filename heuristics or separate mapping is used.
New/renamed files go to `UNCLASSIFIED` in code-unit filename order; deleted files
are removed. A rename needs human reclassification if its old group should be
retained. To classify a test, move its link between marked lists, then run
`--write`. Duplicate links are detected by `--check`; `--write` keeps the first
category in document order. Malformed regions fail without writing. `--check`
is read-only and fails on missing, stale, duplicate, or unsorted entries. CI
checks drift and generator regressions without installing dependencies or
running the full suite in the catalog job. The existing suite job is unchanged.

## AUTH

Account access, sign-in, session lifecycle, and authentication UI.

<!-- test-catalog:AUTH:start -->
- [accountAccessFoundation.test.cjs](accountAccessFoundation.test.cjs)
- [authBypassInteraction.test.cjs](authBypassInteraction.test.cjs)
- [authGate.test.cjs](authGate.test.cjs)
- [authLifecycle.test.cjs](authLifecycle.test.cjs)
- [authSessionRuntime.test.cjs](authSessionRuntime.test.cjs)
- [authenticationSecurity.test.cjs](authenticationSecurity.test.cjs)
- [durableAuthSession.test.cjs](durableAuthSession.test.cjs)
- [g5SessionRevocationSecurity.test.cjs](g5SessionRevocationSecurity.test.cjs)
- [googleOAuthSecurity.test.cjs](googleOAuthSecurity.test.cjs)
- [googleSigninReliability.test.cjs](googleSigninReliability.test.cjs)
- [membershipBadgeInteraction108Dev8f.test.cjs](membershipBadgeInteraction108Dev8f.test.cjs)
<!-- test-catalog:AUTH:end -->

## CLOUD_SYNC_AND_STORAGE

Cloud reconciliation, local persistence, backup, import recovery, and retirement.

<!-- test-catalog:CLOUD_SYNC_AND_STORAGE:start -->
- [adversarialDev13.test.cjs](adversarialDev13.test.cjs)
- [backupResiduals.test.cjs](backupResiduals.test.cjs)
- [backupRestoreHardening.test.cjs](backupRestoreHardening.test.cjs)
- [backupRoundTrip.test.cjs](backupRoundTrip.test.cjs)
- [backupV2.test.cjs](backupV2.test.cjs)
- [cloudSetlistSync.test.cjs](cloudSetlistSync.test.cjs)
- [cloudSongbookSync.test.cjs](cloudSongbookSync.test.cjs)
- [crossTabDataIntegrity.test.cjs](crossTabDataIntegrity.test.cjs)
- [deleteLifecycleRecovery.test.cjs](deleteLifecycleRecovery.test.cjs)
- [dev8bLocalCloudSync.test.cjs](dev8bLocalCloudSync.test.cjs)
- [jsonBackup.test.cjs](jsonBackup.test.cjs)
- [legacyImportCompatibility.test.cjs](legacyImportCompatibility.test.cjs)
- [libraryLegacyIsolation.test.cjs](libraryLegacyIsolation.test.cjs)
- [libraryStorageAuthorization.test.cjs](libraryStorageAuthorization.test.cjs)
- [localStorageHardening.test.cjs](localStorageHardening.test.cjs)
- [persistenceDataIntegrity.test.cjs](persistenceDataIntegrity.test.cjs)
- [qaBackupFixture.test.cjs](qaBackupFixture.test.cjs)
- [recoveryBannerEnvGuard.test.cjs](recoveryBannerEnvGuard.test.cjs)
- [semanticRepairDryRun.test.cjs](semanticRepairDryRun.test.cjs)
- [storageRecoveryUi.test.cjs](storageRecoveryUi.test.cjs)
- [storageRetirement.test.cjs](storageRetirement.test.cjs)
- [syncDedup.test.cjs](syncDedup.test.cjs)
- [syncJournal.test.cjs](syncJournal.test.cjs)
<!-- test-catalog:CLOUD_SYNC_AND_STORAGE:end -->

## THEMES

Presets, palettes, typography, semantic tokens, theme lifecycle, and theme sync.

<!-- test-catalog:THEMES:start -->
- [dev3bThemePresetRefresh.test.cjs](dev3bThemePresetRefresh.test.cjs)
- [dev3cCustomPaletteV2.test.cjs](dev3cCustomPaletteV2.test.cjs)
- [dev3dCustomPaletteEditorAndPresets.test.cjs](dev3dCustomPaletteEditorAndPresets.test.cjs)
- [dev3eTypographyFonts.test.cjs](dev3eTypographyFonts.test.cjs)
- [dev3fHeaderSemanticTokens.test.cjs](dev3fHeaderSemanticTokens.test.cjs)
- [dev3gThemeStudioLifecycle.test.cjs](dev3gThemeStudioLifecycle.test.cjs)
- [dev3hThemeStudioHardening.test.cjs](dev3hThemeStudioHardening.test.cjs)
- [dev3iCanonicalThemeRuntime.test.cjs](dev3iCanonicalThemeRuntime.test.cjs)
- [dev3kFactoryThemeLifecycle.test.cjs](dev3kFactoryThemeLifecycle.test.cjs)
- [dev3lSemanticColorCoverage.test.cjs](dev3lSemanticColorCoverage.test.cjs)
- [themeSyncUiPolish108Dev8d.test.cjs](themeSyncUiPolish108Dev8d.test.cjs)
<!-- test-catalog:THEMES:end -->

## STAGE

Performance controls, casting, navigation, continuity, and session persistence.

<!-- test-catalog:STAGE:start -->
- [dev3QolNavigationStageControls.test.cjs](dev3QolNavigationStageControls.test.cjs)
- [fullscreenStageQol.test.cjs](fullscreenStageQol.test.cjs)
- [issue361StageSearch.test.cjs](issue361StageSearch.test.cjs)
- [stageCastRouting.test.cjs](stageCastRouting.test.cjs)
- [stageContinuityInput.test.cjs](stageContinuityInput.test.cjs)
- [stageLifecycle.test.cjs](stageLifecycle.test.cjs)
- [stageSectionNavigationDock.test.cjs](stageSectionNavigationDock.test.cjs)
- [stageSessionPersistence.test.cjs](stageSessionPersistence.test.cjs)
<!-- test-catalog:STAGE:end -->

## SONGBOOK_AND_EDITOR

Library/setlist UI, editing, chords, metadata, search, and sharing interactions.

<!-- test-catalog:SONGBOOK_AND_EDITOR:start -->
- [chordProMetadataRevamp.test.cjs](chordProMetadataRevamp.test.cjs)
- [dev2aFieldHardening.test.cjs](dev2aFieldHardening.test.cjs)
- [dev2bFieldFixAndChordRendering.test.cjs](dev2bFieldFixAndChordRendering.test.cjs)
- [dev2bUiCleanlinessAndNavigation.test.cjs](dev2bUiCleanlinessAndNavigation.test.cjs)
- [dev2cUiPolishAndReceiptRetirement.test.cjs](dev2cUiPolishAndReceiptRetirement.test.cjs)
- [dev3SearchUiCleanup.test.cjs](dev3SearchUiCleanup.test.cjs)
- [dev3aFieldFixes.test.cjs](dev3aFieldFixes.test.cjs)
- [dev4ChordFoundation.test.cjs](dev4ChordFoundation.test.cjs)
- [dev4aTrustedChordVoicingCoverage.test.cjs](dev4aTrustedChordVoicingCoverage.test.cjs)
- [dev4bExtendedChordCatalogAndQuickPreview.test.cjs](dev4bExtendedChordCatalogAndQuickPreview.test.cjs)
- [dev5AiMetadataAndOriginalKeyAlignment.test.cjs](dev5AiMetadataAndOriginalKeyAlignment.test.cjs)
- [dev5aMetadataLookupEditorUx.test.cjs](dev5aMetadataLookupEditorUx.test.cjs)
- [dev5aWorkersAiModelHeaderNav.test.cjs](dev5aWorkersAiModelHeaderNav.test.cjs)
- [dev5bQrSetlistSharingAndDuplicateSaveFix.test.cjs](dev5bQrSetlistSharingAndDuplicateSaveFix.test.cjs)
- [dev5cFieldQaUiCorrections.test.cjs](dev5cFieldQaUiCorrections.test.cjs)
- [dev5cMetadataSemanticsCorrection.test.cjs](dev5cMetadataSemanticsCorrection.test.cjs)
- [dev5cQolAndFieldFix.test.cjs](dev5cQolAndFieldFix.test.cjs)
- [dev5dMetadataStatusJustifier.test.cjs](dev5dMetadataStatusJustifier.test.cjs)
- [dropdownPortal.test.cjs](dropdownPortal.test.cjs)
- [editorLibraryQol108Dev8e.test.cjs](editorLibraryQol108Dev8e.test.cjs)
- [g2SetlistImportSafety.test.cjs](g2SetlistImportSafety.test.cjs)
- [g7SongbookSetlistUiPolish.test.cjs](g7SongbookSetlistUiPolish.test.cjs)
- [issue107ToolbarBrowser.test.cjs](issue107ToolbarBrowser.test.cjs)
- [issue109KeySemantics.test.cjs](issue109KeySemantics.test.cjs)
- [librarySetlistBulkQol108Dev8f.test.cjs](librarySetlistBulkQol108Dev8f.test.cjs)
- [librarySetlistDensityQol.test.cjs](librarySetlistDensityQol.test.cjs)
- [mainSetlistCardActions.test.cjs](mainSetlistCardActions.test.cjs)
- [numbersNotation.test.cjs](numbersNotation.test.cjs)
- [onlineSearchProvider.test.cjs](onlineSearchProvider.test.cjs)
- [setlistImportRouting.test.cjs](setlistImportRouting.test.cjs)
- [setlistManagerAppWiring.test.cjs](setlistManagerAppWiring.test.cjs)
- [setlistManagerGtar1.test.cjs](setlistManagerGtar1.test.cjs)
- [setlistMembership.test.cjs](setlistMembership.test.cjs)
- [slashChords.test.cjs](slashChords.test.cjs)
- [songParser.test.cjs](songParser.test.cjs)
- [songbookDataFoundation.test.cjs](songbookDataFoundation.test.cjs)
- [songsVsSetlistsSearchUx.test.cjs](songsVsSetlistsSearchUx.test.cjs)
- [swipeCardActions.test.cjs](swipeCardActions.test.cjs)
- [transposeKeyCorrectness.test.cjs](transposeKeyCorrectness.test.cjs)
- [uiCopyDensityCleanup108Dev8c.test.cjs](uiCopyDensityCleanup108Dev8c.test.cjs)
<!-- test-catalog:SONGBOOK_AND_EDITOR:end -->

## SECURITY_AND_API

API trust boundaries, abuse protection, sharing authorization, and safe logging.

<!-- test-catalog:SECURITY_AND_API:start -->
- [dev2ApiSecurityHardening.test.cjs](dev2ApiSecurityHardening.test.cjs)
- [dev2QrSharingAuthGuard.test.cjs](dev2QrSharingAuthGuard.test.cjs)
- [dev2SecurityRemediation.test.cjs](dev2SecurityRemediation.test.cjs)
- [g1ApiSecurityHardening.test.cjs](g1ApiSecurityHardening.test.cjs)
- [g2DistributedAbuseProtection.test.cjs](g2DistributedAbuseProtection.test.cjs)
- [g3QrSharingRevocation.test.cjs](g3QrSharingRevocation.test.cjs)
- [g4BrowserSecurityHeadersCsp.test.cjs](g4BrowserSecurityHeadersCsp.test.cjs)
- [preAuthDebugLogs.test.cjs](preAuthDebugLogs.test.cjs)
- [ugBodyLimits.test.cjs](ugBodyLimits.test.cjs)
- [ugScraperContract.test.cjs](ugScraperContract.test.cjs)
<!-- test-catalog:SECURITY_AND_API:end -->

## INFRASTRUCTURE

Build/runtime configuration, release contracts, PWA lifecycle, and repository checks.

<!-- test-catalog:INFRASTRUCTURE:start -->
- [dev3mLintBehavior.test.cjs](dev3mLintBehavior.test.cjs)
- [devVersionAndReleaseIdentity.test.cjs](devVersionAndReleaseIdentity.test.cjs)
- [fieldCorrections108Dev8b.test.cjs](fieldCorrections108Dev8b.test.cjs)
- [functionsTypecheckGate.test.cjs](functionsTypecheckGate.test.cjs)
- [githubTagMetadata.test.cjs](githubTagMetadata.test.cjs)
- [prodCleanRebaseline.test.cjs](prodCleanRebaseline.test.cjs)
- [prodPromotionWorkflow.test.cjs](prodPromotionWorkflow.test.cjs)
- [prodReadinessDev8.test.cjs](prodReadinessDev8.test.cjs)
- [pwaUpdateLifecycle.test.cjs](pwaUpdateLifecycle.test.cjs)
- [saveStatusAndPwaHardening.test.cjs](saveStatusAndPwaHardening.test.cjs)
- [sourceTextPortability.test.cjs](sourceTextPortability.test.cjs)
- [testCatalog.test.cjs](testCatalog.test.cjs)
- [viteWatcherConfig.test.cjs](viteWatcherConfig.test.cjs)
- [webOnlyRepositoryBoundary.test.cjs](webOnlyRepositoryBoundary.test.cjs)
<!-- test-catalog:INFRASTRUCTURE:end -->

## UNCLASSIFIED

New or renamed tests await a human choice of primary category.

<!-- test-catalog:UNCLASSIFIED:start -->
- [aboutModal.test.cjs](aboutModal.test.cjs)
- [advancedChordProEditor416.test.cjs](advancedChordProEditor416.test.cjs)
- [advancedToolsDialogs528.test.cjs](advancedToolsDialogs528.test.cjs)
- [anonymousSetlistSharing433.test.cjs](anonymousSetlistSharing433.test.cjs)
- [appModalsReducer.test.cjs](appModalsReducer.test.cjs)
- [appStartVersionLog.test.cjs](appStartVersionLog.test.cjs)
- [arrangementHelper741.test.cjs](arrangementHelper741.test.cjs)
- [backupRestoreCenterMenu.test.cjs](backupRestoreCenterMenu.test.cjs)
- [backupV2Scale.test.cjs](backupV2Scale.test.cjs)
- [bandSyncAmbiguousAnchor674.test.cjs](bandSyncAmbiguousAnchor674.test.cjs)
- [bandSyncClient520.test.cjs](bandSyncClient520.test.cjs)
- [bandSyncExtension520.test.cjs](bandSyncExtension520.test.cjs)
- [bandSyncFollowerImmersive667.test.cjs](bandSyncFollowerImmersive667.test.cjs)
- [bandSyncHub520.test.cjs](bandSyncHub520.test.cjs)
- [bandSyncP1c520.test.cjs](bandSyncP1c520.test.cjs)
- [bandSyncP1f520.test.cjs](bandSyncP1f520.test.cjs)
- [bandSyncPinnedHeader674.test.cjs](bandSyncPinnedHeader674.test.cjs)
- [bandSyncProPresenterRelay659.test.cjs](bandSyncProPresenterRelay659.test.cjs)
- [bandSyncProtocol520.test.cjs](bandSyncProtocol520.test.cjs)
- [bandSyncQrScan660.test.cjs](bandSyncQrScan660.test.cjs)
- [batchUiTweaks574.test.cjs](batchUiTweaks574.test.cjs)
- [bundleSplitBoundaries.test.cjs](bundleSplitBoundaries.test.cjs)
- [chordProSections.test.cjs](chordProSections.test.cjs)
- [cloudBackupDialog689.test.cjs](cloudBackupDialog689.test.cjs)
- [cloudBackupFoundation689.test.cjs](cloudBackupFoundation689.test.cjs)
- [cloudBackupNames825.test.cjs](cloudBackupNames825.test.cjs)
- [cloudBackupNow689.test.cjs](cloudBackupNow689.test.cjs)
- [cloudBackupPasskey773.test.cjs](cloudBackupPasskey773.test.cjs)
- [cloudBackupProdGtar1716.test.cjs](cloudBackupProdGtar1716.test.cjs)
- [cloudBackupStatus794.test.cjs](cloudBackupStatus794.test.cjs)
- [cloudSetlistSharing690.test.cjs](cloudSetlistSharing690.test.cjs)
- [cloudSetlistSharingUi690.test.cjs](cloudSetlistSharingUi690.test.cjs)
- [cloudSyncAndBackdropUx.test.cjs](cloudSyncAndBackdropUx.test.cjs)
- [contextualHelpUiPolish418.test.cjs](contextualHelpUiPolish418.test.cjs)
- [crossAccountContainment.test.cjs](crossAccountContainment.test.cjs)
- [debugLogStore.test.cjs](debugLogStore.test.cjs)
- [debugLogsPreAuthRedaction.test.cjs](debugLogsPreAuthRedaction.test.cjs)
- [deviceAuthStartup.test.cjs](deviceAuthStartup.test.cjs)
- [deviceLibrary.test.cjs](deviceLibrary.test.cjs)
- [deviceSignInFallback.test.cjs](deviceSignInFallback.test.cjs)
- [duplicateSongCheck.test.cjs](duplicateSongCheck.test.cjs)
- [editorLeaveSaveFeedback.test.cjs](editorLeaveSaveFeedback.test.cjs)
- [explorerDragDrop.test.cjs](explorerDragDrop.test.cjs)
- [explorerFullPort.test.cjs](explorerFullPort.test.cjs)
- [explorerPhase2Layout.test.cjs](explorerPhase2Layout.test.cjs)
- [extensionHost.test.cjs](extensionHost.test.cjs)
- [foldersTagsShortcuts.test.cjs](foldersTagsShortcuts.test.cjs)
- [gh683ExportPolish.test.cjs](gh683ExportPolish.test.cjs)
- [gtar1Export.test.cjs](gtar1Export.test.cjs)
- [gtar1OnlineProviderPolicy632.test.cjs](gtar1OnlineProviderPolicy632.test.cjs)
- [guitarSongs632.test.cjs](guitarSongs632.test.cjs)
- [layoutDirective332.test.cjs](layoutDirective332.test.cjs)
- [libraryStorageSeam.test.cjs](libraryStorageSeam.test.cjs)
- [libraryStore.test.cjs](libraryStore.test.cjs)
- [libraryStoreScale.test.cjs](libraryStoreScale.test.cjs)
- [liveLyricScroll.test.cjs](liveLyricScroll.test.cjs)
- [liveLyrics.test.cjs](liveLyrics.test.cjs)
- [loggerCapture.test.cjs](loggerCapture.test.cjs)
- [manualCloudBackup.test.cjs](manualCloudBackup.test.cjs)
- [manualCloudBackupUi.test.cjs](manualCloudBackupUi.test.cjs)
- [metronomeEngine.test.cjs](metronomeEngine.test.cjs)
- [midiActionAllowlist.test.cjs](midiActionAllowlist.test.cjs)
- [midiAdvancedDialog.test.cjs](midiAdvancedDialog.test.cjs)
- [midiAdvancedEngine.test.cjs](midiAdvancedEngine.test.cjs)
- [midiAdvancedToolsRow.test.cjs](midiAdvancedToolsRow.test.cjs)
- [midiDialog.test.cjs](midiDialog.test.cjs)
- [midiDispatch.test.cjs](midiDispatch.test.cjs)
- [midiEngineLifecycle.test.cjs](midiEngineLifecycle.test.cjs)
- [midiLearnDialog.test.cjs](midiLearnDialog.test.cjs)
- [midiLimits.test.cjs](midiLimits.test.cjs)
- [midiLoader.test.cjs](midiLoader.test.cjs)
- [midiMapping.test.cjs](midiMapping.test.cjs)
- [midiMessageParse.test.cjs](midiMessageParse.test.cjs)
- [midiSettingsPersistence.test.cjs](midiSettingsPersistence.test.cjs)
- [multiTagFoundation.test.cjs](multiTagFoundation.test.cjs)
- [musicExplorerDrawer.test.cjs](musicExplorerDrawer.test.cjs)
- [nativeTooltipToPopover.test.cjs](nativeTooltipToPopover.test.cjs)
- [onlineSourceSettings516.test.cjs](onlineSourceSettings516.test.cjs)
- [onlineSourcesOptIn453.test.cjs](onlineSourcesOptIn453.test.cjs)
- [onlineSourcesRow516.test.cjs](onlineSourcesRow516.test.cjs)
- [onsongImport.test.cjs](onsongImport.test.cjs)
- [performanceEdit765.test.cjs](performanceEdit765.test.cjs)
- [performanceHistory734.test.cjs](performanceHistory734.test.cjs)
- [performanceRecap738.test.cjs](performanceRecap738.test.cjs)
- [presentationCheck.test.cjs](presentationCheck.test.cjs)
- [presentationCheckPanel.test.cjs](presentationCheckPanel.test.cjs)
- [presentationPosition.test.cjs](presentationPosition.test.cjs)
- [previewBuildIdentity.test.cjs](previewBuildIdentity.test.cjs)
- [proPresenterFollower.test.cjs](proPresenterFollower.test.cjs)
- [proPresenterUiUxPolish.test.cjs](proPresenterUiUxPolish.test.cjs)
- [pwaStartupAutoUpdate657.test.cjs](pwaStartupAutoUpdate657.test.cjs)
- [pwaUpdateCheck.test.cjs](pwaUpdateCheck.test.cjs)
- [qaBackupFixtureScale.test.cjs](qaBackupFixtureScale.test.cjs)
- [r2VersionBootstrap.test.cjs](r2VersionBootstrap.test.cjs)
- [recoveryArchivesIdb.test.cjs](recoveryArchivesIdb.test.cjs)
- [recoveryDataPanel.test.cjs](recoveryDataPanel.test.cjs)
- [recoveryResolution.test.cjs](recoveryResolution.test.cjs)
- [recoveryRetentionGuidance.test.cjs](recoveryRetentionGuidance.test.cjs)
- [releaseFeatureParity672.test.cjs](releaseFeatureParity672.test.cjs)
- [retiredLegacyShareAndSync453.test.cjs](retiredLegacyShareAndSync453.test.cjs)
- [scaleBaseline.test.cjs](scaleBaseline.test.cjs)
- [sectionTagSuggest740.test.cjs](sectionTagSuggest740.test.cjs)
- [sectionTagSuggestUi740.test.cjs](sectionTagSuggestUi740.test.cjs)
- [setlistAutoFollow.test.cjs](setlistAutoFollow.test.cjs)
- [setlistDragReorder799.test.cjs](setlistDragReorder799.test.cjs)
- [setlistExportSongs646.test.cjs](setlistExportSongs646.test.cjs)
- [setlistImportQrScan595.test.cjs](setlistImportQrScan595.test.cjs)
- [setlistIntegratedOptionsRevamp579.test.cjs](setlistIntegratedOptionsRevamp579.test.cjs)
- [setlistMembershipIndex.test.cjs](setlistMembershipIndex.test.cjs)
- [setlistMergeConflictSkip.test.cjs](setlistMergeConflictSkip.test.cjs)
- [setlistMultiSelectFolderPin771.test.cjs](setlistMultiSelectFolderPin771.test.cjs)
- [setlistNotes735.test.cjs](setlistNotes735.test.cjs)
- [setlistShareSwipe346.test.cjs](setlistShareSwipe346.test.cjs)
- [setlistTrashAppWiring.test.cjs](setlistTrashAppWiring.test.cjs)
- [setlistUiSimplification649.test.cjs](setlistUiSimplification649.test.cjs)
- [setlistViewerNavigation.test.cjs](setlistViewerNavigation.test.cjs)
- [setlistWorkspaceGtar1.test.cjs](setlistWorkspaceGtar1.test.cjs)
- [smartThemeBackup372.test.cjs](smartThemeBackup372.test.cjs)
- [songArrangement.test.cjs](songArrangement.test.cjs)
- [songExport.test.cjs](songExport.test.cjs)
- [songNavigation626.test.cjs](songNavigation626.test.cjs)
- [songReportCollapse742.test.cjs](songReportCollapse742.test.cjs)
- [songbookTagFilter.test.cjs](songbookTagFilter.test.cjs)
- [songsLibraryMenu.test.cjs](songsLibraryMenu.test.cjs)
- [stageAutoFollowRender.test.cjs](stageAutoFollowRender.test.cjs)
- [stageBackupCenterGuard.test.cjs](stageBackupCenterGuard.test.cjs)
- [stageCast2.test.cjs](stageCast2.test.cjs)
- [stageCast2AuthLeaseAdmission.test.cjs](stageCast2AuthLeaseAdmission.test.cjs)
- [stageCast2Backend.test.cjs](stageCast2Backend.test.cjs)
- [stageCast2DevEnablement.test.cjs](stageCast2DevEnablement.test.cjs)
- [stageCast2Integration.test.cjs](stageCast2Integration.test.cjs)
- [stageCast2Qr.test.cjs](stageCast2Qr.test.cjs)
- [stageCast2Resilience.test.cjs](stageCast2Resilience.test.cjs)
- [stageCast2Runtime.test.cjs](stageCast2Runtime.test.cjs)
- [stageCast2Ui.test.cjs](stageCast2Ui.test.cjs)
- [stageCommandSeam.test.cjs](stageCommandSeam.test.cjs)
- [stagePreviewGtar1.test.cjs](stagePreviewGtar1.test.cjs)
- [stageToolsAnyScreen.test.cjs](stageToolsAnyScreen.test.cjs)
- [stageToolsSplit.test.cjs](stageToolsSplit.test.cjs)
- [storageQuotaRecovery.test.cjs](storageQuotaRecovery.test.cjs)
- [swPrecacheGate.test.cjs](swPrecacheGate.test.cjs)
- [swipeRenameTouchBehavior.test.cjs](swipeRenameTouchBehavior.test.cjs)
- [syncCenterLayout.test.cjs](syncCenterLayout.test.cjs)
- [tagControlsColors.test.cjs](tagControlsColors.test.cjs)
- [testTiers.test.cjs](testTiers.test.cjs)
- [themeModeAssignment369.test.cjs](themeModeAssignment369.test.cjs)
- [tunerEngine.test.cjs](tunerEngine.test.cjs)
- [tunerMath.test.cjs](tunerMath.test.cjs)
- [tunerPitch.test.cjs](tunerPitch.test.cjs)
- [tvPresentationPolish.test.cjs](tvPresentationPolish.test.cjs)
- [uiHelperCopy224.test.cjs](uiHelperCopy224.test.cjs)
- [uiUxPolish403.test.cjs](uiUxPolish403.test.cjs)
- [uiUxPolish436.test.cjs](uiUxPolish436.test.cjs)
- [workspacePreviewPane579.test.cjs](workspacePreviewPane579.test.cjs)
<!-- test-catalog:UNCLASSIFIED:end -->
