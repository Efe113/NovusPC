/**
 * Every shortcut the shell actually binds, grouped once for the Settings card and the F1 dialog
 * (1.3.0). One list means the two surfaces can never disagree about which keys exist; the keys are
 * physical strokes, the labels come from the dictionary. Adding a binding means adding it here,
 * next to the handler that implements it (AppShell / BrowserPage / HubPage / the native menu).
 */
export function shortcutGroups(t) {
  return [
    {
      id: 'general',
      name: t('set.scGeneral'),
      icon: 'command',
      items: [
        { keys: 'Ctrl K', label: t('set.scPalette') },
        { keys: 'Alt 1 … 9', label: t('set.scPages') },
        { keys: '/', label: t('set.scFocus') },
        { keys: 'Alt B', label: t('set.scSidebar') },
        { keys: 'F5', label: t('set.scRefresh') },
        { keys: 'F11', label: t('menu.fullscreen') },
        { keys: 'F1', label: t('set.scShortcuts') },
      ],
    },
    {
      id: 'browser',
      name: t('set.scBrowser'),
      icon: 'tab',
      items: [
        { keys: 'Ctrl T', label: t('set.scNewTab') },
        /* 1.4.0: gizli sekme ve açık sekmeyi sansürle. */
        { keys: 'Ctrl Shift P', label: t('set.scPrivateTab') },
        { keys: 'Ctrl W', label: t('set.scCloseTab') },
        { keys: 'Ctrl Shift T', label: t('set.scReopenTab') },
        { keys: 'Ctrl H', label: t('set.scHistory') },
        { keys: 'Ctrl Tab', label: t('set.scNextTab') },
        { keys: 'Ctrl 1 … 9', label: t('set.scJumpTab') },
        { keys: 'Ctrl F', label: t('set.scFind') },
        { keys: 'Alt Shift 1 … 5', label: t('set.scLayout') },
        { keys: 'Ctrl Shift D', label: t('set.scDetach') },
        { keys: 'Ctrl Shift X', label: t('set.scCensorTab') },
      ],
    },
    {
      id: 'hub',
      name: 'Link Hub',
      icon: 'link',
      items: [
        { keys: 'V', label: t('set.scView') },
        { keys: 'F', label: t('set.scFilter') },
        { keys: t('set.scDragKey'), label: t('set.scReorder') },
      ],
    },
  ];
}
