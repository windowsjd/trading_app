import { semantic } from './tokens.ts';

// Use the existing neutral gray for actions, leaving the tinted pair for filters.
export const secondaryButton = {
  borderRadius: 12,
  backgroundColor: semantic.border,
} as const;

// Reserve the outline in both states so selecting a filter doesn't move its neighbours.
export const filterChip = {
  base: {
    minHeight: 44, justifyContent: 'center', alignItems: 'center',
    borderRadius: 8, borderWidth: 1, borderColor: 'transparent',
    backgroundColor: semantic.raised, paddingHorizontal: 12, paddingVertical: 10,
  },
  selected: { backgroundColor: semantic.secondaryActionSurface, borderColor: semantic.secondaryActionForeground },
  text: { color: semantic.secondary, fontWeight: '500' },
  selectedText: { color: semantic.secondaryActionForeground, fontWeight: '700' },
} as const;
