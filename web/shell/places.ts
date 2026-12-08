import type { LucideIcon } from 'lucide-react';
import { Layers, Monitor, Plug, Server } from '@/components/ui/icons';

/** One place in the app's navigation. */
export interface Place {
  to: '/spaces' | '/machines' | '/providers' | '/servers';
  label: string;
  icon: LucideIcon;
}

/** The app's places, in the order the navigation shows them. */
export const PLACES: readonly Place[] = [
  { to: '/spaces', label: 'Spaces', icon: Layers },
  { to: '/machines', label: 'Machines', icon: Monitor },
  { to: '/providers', label: 'Providers', icon: Plug },
  { to: '/servers', label: 'Servers', icon: Server },
];
