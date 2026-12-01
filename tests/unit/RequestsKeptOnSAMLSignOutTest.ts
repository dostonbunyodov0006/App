import {renderHook} from '@testing-library/react-native';

import useRequestsKeptOnSAMLSignOut from '@hooks/useRequestsKeptOnSAMLSignOut';

import * as PersistedRequests from '@libs/actions/PersistedRequests';
import sendOrDeleteRequestsKeptOnSAMLSignOut from '@libs/actions/sendOrDeleteRequestsKeptOnSAMLSignOut';
import redirectToSignIn from '@libs/actions/SignInRedirect';
import getAdaptedStateFromPath from '@libs/Navigation/helpers/getAdaptedStateFromPath';
import navigationRef from '@libs/Navigation/navigationRef';
import {flush} from '@libs/Network/SequentialQueue';

import CONST from '@src/CONST';
import NAVIGATORS from '@src/NAVIGATORS';
import ONYXKEYS from '@src/ONYXKEYS';
import SCREENS from '@src/SCREENS';
import type {AnyRequest} from '@src/types/onyx';

import type {NavigationState} from '@react-navigation/native';

import Onyx from 'react-native-onyx';

import getOnyxValue from '../utils/getOnyxValue';
import waitForBatchedUpdates from '../utils/waitForBatchedUpdates';

jest.mock('@libs/Network/SequentialQueue', () => ({flush: jest.fn()}));

// These cases cover web, where a request holding a File can't be stored, and Jest would otherwise load the native variant
jest.mock('@libs/canPersistRequest', () => jest.requireActual<Record<string, unknown>>('../../src/libs/canPersistRequest/index.ts'));

const ACCOUNT_ID = 1;
const OTHER_ACCOUNT_ID = 2;
const DRAFT_KEY = `${ONYXKEYS.COLLECTION.REPORT_DRAFT_COMMENT}123` as const;

const uploadingReceipt: AnyRequest = {command: 'RequestMoney', data: {transactionID: '1'}, requestIndex: 1};
const queuedComment: AnyRequest = {command: 'AddComment', data: {reportID: '123'}, requestIndex: 2};

beforeAll(() => Onyx.init({keys: ONYXKEYS}));

const FILTERED_REPORTS_PATH = '/search?q=type%3Aexpense%20status%3Aoutstanding';

/** Puts the filtered Reports page on screen, opened from a link so it was never saved, with Test Tools on top if asked */
function mockReportsPageOnScreen(withTestToolsOnTop: boolean) {
    // The sign-out only reads routes, names, params and the index, so a rehydrated state stands in for a mounted one.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    const pageState = getAdaptedStateFromPath(FILTERED_REPORTS_PATH) as unknown as NavigationState;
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
    const routes = withTestToolsOnTop ? [...pageState.routes, testToolsRoute] : pageState.routes;
    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    jest.spyOn(navigationRef, 'getRootState').mockReturnValue({...pageState, routes, index: routes.length - 1});
}

beforeEach(async () => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    PersistedRequests.clear();
    await Onyx.clear();
    await Onyx.set(ONYXKEYS.SESSION, {accountID: ACCOUNT_ID, email: 'member@saml.com', authToken: 'token'});
    await Onyx.set(DRAFT_KEY, 'Lunch with the team');
    await waitForBatchedUpdates();
});

async function queueRequestsWithOneUploading() {
    PersistedRequests.save(uploadingReceipt);
    PersistedRequests.save(queuedComment);
    PersistedRequests.processNextRequest();
    await waitForBatchedUpdates();
}

describe('requests kept on a SAML sign-out', () => {
    it('sets aside the queued requests, including the one being sent, and keeps typed comments', async () => {
        // Given a receipt that is uploading and a comment still waiting in the queue
        await queueRequestsWithOneUploading();

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then both requests are kept under their account in queue order, and the typed comment survives the clear
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toEqual({accountID: ACCOUNT_ID, requests: [uploadingReceipt, queuedComment]});
        expect(await getOnyxValue(DRAFT_KEY)).toBe('Lunch with the team');
    });

    it('deletes the typed comments when a different account signs in, even with nothing queued', async () => {
        // Given a typed comment and nothing waiting in the queue
        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then the account that typed the comment is still known, so a different account signing in deletes it
        const requestsKeptOnSAMLSignOut = await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT);
        expect(requestsKeptOnSAMLSignOut).toEqual({accountID: ACCOUNT_ID, requests: []});
        if (requestsKeptOnSAMLSignOut) {
            await sendOrDeleteRequestsKeptOnSAMLSignOut(requestsKeptOnSAMLSignOut, OTHER_ACCOUNT_ID);
        }
        await waitForBatchedUpdates();
        expect(await getOnyxValue(DRAFT_KEY)).toBeUndefined();
    });

    it('keeps the requests set aside while this tab is still signed in', async () => {
        // Given a signed in tab that sends kept requests again, with a comment waiting in the queue
        renderHook(() => useRequestsKeptOnSAMLSignOut());
        PersistedRequests.save(queuedComment);
        await waitForBatchedUpdates();

        // Storage takes a moment to clear in the app, long enough for the tab to see what is set aside
        const clear = Onyx.clear.bind(Onyx);
        jest.spyOn(Onyx, 'clear').mockImplementationOnce(async (keysToPreserve) => {
            await waitForBatchedUpdates();
            return clear(keysToPreserve);
        });

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then the comment is still set aside, since the tab only sends it again after the next sign-in
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toEqual({accountID: ACCOUNT_ID, requests: [queuedComment]});
    });

    it('keeps what another tab set aside when this tab has no session left', async () => {
        // Given another tab already set the requests aside and cleared the session
        const requestsKeptOnSAMLSignOut = {accountID: ACCOUNT_ID, requests: [uploadingReceipt, queuedComment]};
        await Onyx.set(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT, requestsKeptOnSAMLSignOut);
        await Onyx.set(ONYXKEYS.SESSION, null);
        await waitForBatchedUpdates();

        // When SAML signs this tab out too
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then its clear doesn't delete what the first tab set aside
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toEqual(requestsKeptOnSAMLSignOut);
        expect(await getOnyxValue(DRAFT_KEY)).toBe('Lunch with the team');
    });

    it('leaves out a request holding a file so the rest are still kept', async () => {
        // Given a receipt that holds the file itself, as on web, and a comment waiting in the queue
        const receiptWithFile: AnyRequest = {command: 'RequestMoney', data: {transactionID: '3', receipt: new File(['receipt'], 'receipt.jpg')}, requestIndex: 3};
        PersistedRequests.save(receiptWithFile);
        PersistedRequests.save(queuedComment);
        await waitForBatchedUpdates();

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then only the comment is kept, since a file can't be stored on web
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toEqual({accountID: ACCOUNT_ID, requests: [queuedComment]});
    });

    it('does not keep OpenApp or ReconnectApp, since the sign in loads fresh data', async () => {
        // Given the request Invalidate sent being retried, with a comment waiting behind it
        const reconnectApp: AnyRequest = {command: 'ReconnectApp', data: {policyIDList: ['1']}, requestIndex: 4};
        const openApp: AnyRequest = {command: 'OpenApp', data: {policyIDList: ['1']}, requestIndex: 5};
        PersistedRequests.save(reconnectApp);
        PersistedRequests.save(openApp);
        PersistedRequests.save(queuedComment);
        PersistedRequests.processNextRequest();
        await waitForBatchedUpdates();

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then only the comment is kept, so the sign in isn't followed by a stale copy of the data it just loaded
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toEqual({accountID: ACCOUNT_ID, requests: [queuedComment]});
    });

    it.each([
        ['opened from a link', false],
        ['under Test Tools', true],
    ])('comes back to the filtered Reports page %s, not the page saved before it', async (_, withTestToolsOnTop) => {
        // Given an older saved page, and the filtered Reports page on screen that was never saved
        await Onyx.set(ONYXKEYS.LAST_VISITED_PATH, '/home');
        await waitForBatchedUpdates();
        mockReportsPageOnScreen(withTestToolsOnTop);

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then the filtered Reports page is the one the sign in returns to
        expect(await getOnyxValue(ONYXKEYS.LAST_VISITED_PATH)).toBe(FILTERED_REPORTS_PATH);
    });

    it('keeps the saved page when navigation is not ready yet', async () => {
        // Given a saved page and no mounted navigation
        await Onyx.set(ONYXKEYS.LAST_VISITED_PATH, FILTERED_REPORTS_PATH);
        await waitForBatchedUpdates();

        // When SAML signs the person out
        await redirectToSignIn(CONST.SIGN_OUT_REASON.SAML_REQUIRED, undefined, true);
        await waitForBatchedUpdates();

        // Then the saved page is still the one to come back to
        expect(await getOnyxValue(ONYXKEYS.LAST_VISITED_PATH)).toBe(FILTERED_REPORTS_PATH);
    });

    it('does not keep the page when the person signs out themselves', async () => {
        // Given the filtered Reports page on screen
        mockReportsPageOnScreen(false);

        // When the person signs out themselves
        await redirectToSignIn(CONST.SIGN_OUT_REASON.USER_SIGN_OUT);
        await waitForBatchedUpdates();

        // Then no page is kept for the next sign in
        expect(await getOnyxValue(ONYXKEYS.LAST_VISITED_PATH)).toBeUndefined();
    });

    it('keeps nothing when the person signs out themselves', async () => {
        // Given queued requests and a typed comment
        await queueRequestsWithOneUploading();

        // When the person signs out themselves
        await redirectToSignIn(CONST.SIGN_OUT_REASON.USER_SIGN_OUT);
        await waitForBatchedUpdates();

        // Then nothing is kept, so the next person on this device never sees their work
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toBeUndefined();
        expect(await getOnyxValue(DRAFT_KEY)).toBeUndefined();
    });

    it('queues the kept requests again when the same account signs back in', async () => {
        // Given requests kept from a SAML sign-out
        const requestsKeptOnSAMLSignOut = {accountID: ACCOUNT_ID, requests: [uploadingReceipt, queuedComment]};

        // When the same account signs back in
        sendOrDeleteRequestsKeptOnSAMLSignOut(requestsKeptOnSAMLSignOut, ACCOUNT_ID);
        await waitForBatchedUpdates();

        // Then the requests are sent through the normal queue and the typed comment stays
        expect(PersistedRequests.getAll()).toEqual([uploadingReceipt, queuedComment]);
        expect(flush).toHaveBeenCalled();
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toBeUndefined();
        expect(await getOnyxValue(DRAFT_KEY)).toBe('Lunch with the team');
    });

    it('does not queue a kept request twice', async () => {
        // Given another tab already put the receipt back in the queue
        PersistedRequests.save(uploadingReceipt);
        await waitForBatchedUpdates();

        // When this tab handles the same kept requests
        sendOrDeleteRequestsKeptOnSAMLSignOut({accountID: ACCOUNT_ID, requests: [uploadingReceipt, queuedComment]}, ACCOUNT_ID);
        await waitForBatchedUpdates();

        // Then the receipt is queued once, so it can't be created twice
        expect(PersistedRequests.getAll()).toEqual([uploadingReceipt, queuedComment]);
    });

    it('deletes the kept requests and typed comments when a different account signs in', async () => {
        // Given requests kept from a SAML sign-out
        const requestsKeptOnSAMLSignOut = {accountID: ACCOUNT_ID, requests: [uploadingReceipt, queuedComment]};

        // When a different account signs in on the same device
        sendOrDeleteRequestsKeptOnSAMLSignOut(requestsKeptOnSAMLSignOut, OTHER_ACCOUNT_ID);
        await waitForBatchedUpdates();

        // Then nothing of the previous account is sent or shown
        expect(PersistedRequests.getAll()).toEqual([]);
        expect(flush).not.toHaveBeenCalled();
        expect(await getOnyxValue(ONYXKEYS.REQUESTS_KEPT_ON_SAML_SIGN_OUT)).toBeUndefined();
        expect(await getOnyxValue(DRAFT_KEY)).toBeUndefined();
    });
});
