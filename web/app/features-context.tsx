import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { AppDocument } from '@/__generated__/graphql';
import { ALL_FEATURES_ON, type Features } from '@/app/features';
import { APP_QUERY_KEYS } from '@/app/query-keys';
import { request } from '@/lib/gql';

/** What the shell read once: which parts are on. */
const FeaturesContext = createContext<Features>(ALL_FEATURES_ON);

/** Puts the switches the shell read under every page. */
export const FeaturesProvider = FeaturesContext.Provider;

/**
 * Which parts of the app are on, as the shell read them.
 *
 * @returns The switches.
 */
export function useFeatures(): Features {
  return useContext(FeaturesContext);
}

/**
 * Reads the app's version and switches, under `APP_QUERY_KEYS.app`, so `setFeatures` refreshes every reader.
 *
 * @returns The query.
 */
export function useAppInfo() {
  return useQuery({ queryKey: APP_QUERY_KEYS.app, queryFn: () => request(AppDocument) });
}
