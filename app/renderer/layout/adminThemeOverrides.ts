import type { GlobalThemeOverrides } from 'naive-ui'

const bodyColor = 'rgb(16, 16, 20)'
const hoverColor = 'rgba(255, 255, 255, 0.06)'
const surfaceRadius = 'var(--qiln-surface-radius)'
const floatingSurfaceColor = 'rgb(22, 22, 26)'
const floatingBoxShadow = '0 0 0 1px rgba(255, 255, 255, 0.08), 0 8px 24px -4px rgba(0, 0, 0, 0.5)'
const floatingBorderRadius = '3px'
const floatingOptionHoverColor = 'rgba(255, 255, 255, 0.08)'
const cardColor = 'rgb(24, 24, 28)'
const tableBaseColor = 'rgba(24, 24, 28, 0.075)'
const tableHeaderColor = 'rgba(38, 38, 42, 0.3)'
const tableHoverColor = 'rgba(128, 128, 128, 0.01)'

export const railButtonOverrides: GlobalThemeOverrides['Button'] = {
  heightMedium: 'var(--qiln-rail-tile-size)',
  paddingMedium: '0',
  borderRadiusMedium: surfaceRadius,
  fontSizeMedium: '9px',
  colorQuaternaryHover: hoverColor,
  colorOpacitySecondary: '0.16',
  colorOpacitySecondaryHover: '0.22',
}

export const sidebarMenuOverrides: GlobalThemeOverrides['Menu'] = {
  itemHeight: '28px',
  borderRadius: '7px',
  fontSize: '14px',
  itemTextColorActive: '#fff',
  itemTextColorActiveHover: '#fff',
  itemIconColorActive: '#fff',
  itemIconColorActiveHover: '#fff',
}

export const adminThemeOverrides: GlobalThemeOverrides = {
  common: {
    bodyColor,
    primaryColor: '#0a84ff',
    primaryColorHover: '#409cff',
    primaryColorPressed: '#0066cc',
    primaryColorSuppl: '#0a84ff',
    cardColor,
    actionColor: 'rgba(255, 255, 255, 0.04)',
    hoverColor,
    pressedColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.24)',
    dividerColor: 'rgba(255, 255, 255, 0.09)',
  },
  Alert: {
    borderRadius: surfaceRadius,
  },
  Badge: {
    fontSize: '10px',
  },
  Button: {
    paddingSmall: '0 10px',
    iconSizeSmall: '16px',
    iconMarginSmall: '6px',
  },
  Card: {
    borderRadius: surfaceRadius,
  },
  Menu: {
    itemHeight: 'var(--qiln-row-height)',
    borderRadius: surfaceRadius,
    fontSize: '13px',
  },
  Layout: {
    headerColor: bodyColor,
  },
  DataTable: {
    borderRadius: surfaceRadius,
    thPaddingSmall: '8px 12px',
    tdPaddingSmall: '8px 12px',
    tdColor: tableBaseColor,
    tdColorModal: tableBaseColor,
    tdColorPopover: tableBaseColor,
    thColor: tableHeaderColor,
    thColorModal: tableHeaderColor,
    thColorPopover: tableHeaderColor,
    tdColorHover: tableHoverColor,
    tdColorHoverModal: tableHoverColor,
    tdColorHoverPopover: tableHoverColor,
    thColorHover: tableHoverColor,
    thColorHoverModal: tableHoverColor,
    thColorHoverPopover: tableHoverColor,
    tdColorSorting: tableBaseColor,
    tdColorSortingModal: tableBaseColor,
    tdColorSortingPopover: tableBaseColor,
    thColorSorting: tableHeaderColor,
    thColorSortingModal: tableHeaderColor,
    thColorSortingPopover: tableHeaderColor,
  },
  Input: {
    paddingSmall: '0 6px',
    color: 'rgba(255, 255, 255, 0.05)',
    colorFocus: 'rgba(255, 255, 255, 0.1)',
    border: '1px solid transparent',
    borderRadius: '4px',
    borderHover: '1px solid rgba(255, 255, 255, 0.15)',
    borderFocus: '1px solid rgba(255, 255, 255, 0.2)',
    boxShadowFocus: 'none',
  },
  InternalSelectMenu: {
    color: floatingSurfaceColor,
    menuBoxShadow: floatingBoxShadow,
    borderRadius: floatingBorderRadius,
    optionColorHover: floatingOptionHoverColor,
    optionColorActive: floatingOptionHoverColor,
    optionHeightSmall: '28px',
    optionFontSizeSmall: '13px',
    optionHeightMedium: '28px',
    optionFontSizeMedium: '13px',
    paddingSmall: '4px 0',
    paddingMedium: '4px 0',
  },
  Divider: {},
  Dropdown: {
    color: floatingSurfaceColor,
    borderRadius: floatingBorderRadius,
    optionColorHover: floatingOptionHoverColor,
    optionColorActive: floatingOptionHoverColor,
    dividerColor: 'rgba(255, 255, 255, 0.08)',
    optionHeightSmall: '28px',
    fontSizeSmall: '13px',
    optionHeightMedium: '28px',
    fontSizeMedium: '13px',
    padding: '4px 0',
  },
  Popover: {
    color: floatingSurfaceColor,
    boxShadow: floatingBoxShadow,
    borderRadius: floatingBorderRadius,
  },
  Tabs: {
    barColor: '#fff',
    tabTextColorLine: 'rgba(255, 255, 255, 0.65)',
    tabTextColorHoverLine: 'rgba(255, 255, 255, 0.9)',
    tabTextColorActiveLine: '#fff',
    tabGapMediumLine: '24px',
    tabPaddingMediumLine: '8px 0',
    panePaddingMedium: '16px 0 0 0',
  },
  Tooltip: {
    padding: '2px 6px',
    color: 'rgba(12, 12, 15, 0.95)',
    textColor: 'rgba(255, 255, 255, 0.85)',
    boxShadow: '0 4px 12px -2px rgba(0, 0, 0, 0.8)',
  },
}
