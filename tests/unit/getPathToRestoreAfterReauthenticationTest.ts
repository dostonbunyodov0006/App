import getAdaptedStateFromPath from '@libs/Navigation/helpers/getAdaptedStateFromPath';
import getPathToRestoreAfterReauthentication from '@libs/Navigation/helpers/getPathToRestoreAfterReauthentication';

import NAVIGATORS from '@src/NAVIGATORS';
import SCREENS from '@src/SCREENS';

import type {NavigationState} from '@react-navigation/native';

const FILTERED_REPORTS_PATH = '/search?q=type%3Aexpense%20status%3Aoutstanding';

/** The root state a cold start on this path builds, with the index a mounted navigator always has */
function getRootState(path: string): NavigationState {
    // The helper only reads routes, names, params and the index, so a rehydrated state stands in for a mounted one.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    const state = getAdaptedStateFromPath(path) as unknown as NavigationState;
    return {...state, index: state.routes.length - 1};
}

function withTestToolsOnTop(state: NavigationState): NavigationState {
    const testToolsRoute = {
        key: 'test-tools',
        name: NAVIGATORS.TEST_TOOLS_MODAL_NAVIGATOR,
        state: {
            key: 'test-tools-stack',
            index: 0,
            routeNames: [SCREENS.TEST_TOOLS_MODAL.ROOT],
            routes: [{key: 'test-tools-root', name: SCREENS.TEST_TOOLS_MODAL.ROOT}],
            stale: false,
            type: 'stack',
        },
    };
    return {...state, routes: [...state.routes, testToolsRoute], index: state.routes.length};
}

describe('getPathToRestoreAfterReauthentication', () => {
    it('returns the page on screen', () => {
        // Given the filtered Reports page on screen
        const state = getRootState(FILTERED_REPORTS_PATH);

        // Then that page, with its filter, is the one to come back to
        expect(getPathToRestoreAfterReauthentication(state)).toBe(FILTERED_REPORTS_PATH);
    });

    it('returns the page under Test Tools instead of Test Tools itself', () => {
        // Given Test Tools opened on top of the filtered Reports page
        const state = withTestToolsOnTop(getRootState(FILTERED_REPORTS_PATH));

        // Then the Reports page under it is the one to come back to
        expect(getPathToRestoreAfterReauthentication(state)).toBe(FILTERED_REPORTS_PATH);
    });

    it('returns nothing when only screens that are never restored are open', () => {
        // Given only the transition screen
        const state: NavigationState = {
            key: 'root',
            index: 0,
            routeNames: [SCREENS.TRANSITION_BETWEEN_APPS],
            routes: [{key: 'transition', name: SCREENS.TRANSITION_BETWEEN_APPS}],
            stale: false,
            type: 'stack',
        };

        // Then there is no page to save, so the one saved earlier is kept
        expect(getPathToRestoreAfterReauthentication(state)).toBeUndefined();
    });

    it('returns nothing without a navigation state', () => {
        expect(getPathToRestoreAfterReauthentication(undefined)).toBeUndefined();
    });
});
