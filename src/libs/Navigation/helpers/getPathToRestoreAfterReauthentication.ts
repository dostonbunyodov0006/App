import CONST from '@src/CONST';

import type {NavigationState} from '@react-navigation/native';

import {findFocusedRoute} from '@react-navigation/native';

import getPathFromState from './getPathFromState';

/**
 * The page a forced re-auth should come back to: the one on screen, or the first one below
 * screens that are never restored, like Test Tools opened on top of it.
 */
function getPathToRestoreAfterReauthentication(rootState: NavigationState | undefined): string | undefined {
    if (!rootState) {
        return undefined;
    }

    for (let routeCount = rootState.index + 1; routeCount > 0; routeCount--) {
        const state = {
            ...rootState,
            routes: rootState.routes.slice(0, routeCount),
            index: routeCount - 1,
        };
        const focusedRoute = findFocusedRoute(state);
        if (focusedRoute && !CONST.EXCLUDE_FROM_LAST_VISITED_PATH.includes(focusedRoute.name)) {
            return getPathFromState(state);
        }
    }

    return undefined;
}

export default getPathToRestoreAfterReauthentication;
