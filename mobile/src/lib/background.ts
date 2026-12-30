// Runs when a session ends on the computer while OnTask is closed: it unlocks
// the phone without waiting for a tap. iOS skips this if the app was swiped
// away, and then the notification itself is the way back in.

import * as Notifications from 'expo-notifications';
import { isRunningInExpoGo, Platform } from 'expo';
import * as TaskManager from 'expo-task-manager';
import { readNews } from './alerts';
import { endedOnComputer, load } from './store';

const TASK = 'ontask-news';

if (Platform.OS !== 'web' && !isRunningInExpoGo()) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
    const news = 'data' in data ? readNews(data.data) : null;
    if (news?.kind !== 'ended') return Notifications.BackgroundNotificationTaskResult.NoData;
    await load();
    endedOnComputer(news.id);
    return Notifications.BackgroundNotificationTaskResult.NewData;
  });
  Notifications.registerTaskAsync(TASK).catch(() => {});
}
