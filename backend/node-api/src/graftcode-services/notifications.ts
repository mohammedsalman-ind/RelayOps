import { invoke, result, uuid, type Context } from './database.js';

function own(context: Context) {
  const query = context.db.from('notifications').select('id,type,is_read,created_at,reference_id')
    .eq('user_id', context.userId);
  return context.workspaceId ? query.eq('organization_id', context.workspaceId) : query.is('organization_id', null);
}

export class NotificationService {
  /** List the signed-in person's latest notification types, timestamps and read status in this scope. */
  static getNotifications(credential: string): Promise<string> {
    return invoke('getNotifications', credential, {}, false, async (context) =>
      result(await own(context).order('created_at', { ascending: false }).limit(30)));
  }

  /** Mark one of the signed-in person's notifications as read. */
  static markNotificationRead(credential: string, notificationId: string): Promise<string> {
    return invoke('markNotificationRead', credential, { notificationId }, true, async (context) => {
      let query = context.db.from('notifications').update({ is_read: true })
        .eq('user_id', context.userId).eq('id', uuid.parse(notificationId));
      query = context.workspaceId ? query.eq('organization_id', context.workspaceId) : query.is('organization_id', null);
      return result(await query.select('id,is_read').single());
    });
  }
}
