import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '@/firebase';

export const APPOINTMENT_NOTIFICATION_CHANNEL_ID = 'appointment-alarms-v1';

const APPOINTMENT_NOTIFICATION_ID_MIN = 1_000_000_001;
const APPOINTMENT_NOTIFICATION_ID_MAX = 2_147_483_647;

function isAndroidNativePlatform() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function getNotificationMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  return value as Record<string, unknown>;
}

function createAppointmentNotificationId(value: string, reservedIds: Set<number>) {
  let hash = 2166136261;
  for (const character of value) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  const range = APPOINTMENT_NOTIFICATION_ID_MAX - APPOINTMENT_NOTIFICATION_ID_MIN + 1;
  let id = APPOINTMENT_NOTIFICATION_ID_MIN + ((hash >>> 0) % range);
  while (reservedIds.has(id)) {
    id = id === APPOINTMENT_NOTIFICATION_ID_MAX
      ? APPOINTMENT_NOTIFICATION_ID_MIN
      : id + 1;
  }
  reservedIds.add(id);
  return id;
}

async function getReservedNotificationIds(userId: string, excludeAppointmentId?: string) {
  const reservedIds = new Set<number>();
  const [pending, delivered, medications, appointments] = await Promise.all([
    LocalNotifications.getPending(),
    LocalNotifications.getDeliveredNotifications(),
    getDocs(collection(db, 'users', userId, 'medications')),
    getDocs(collection(db, 'users', userId, 'appointments')),
  ]);

  for (const notification of [...pending.notifications, ...delivered.notifications]) {
    if (Number.isInteger(notification.id) && notification.id > 0) reservedIds.add(notification.id);
  }
  for (const medication of medications.docs) {
    const nativeAlarmIds: unknown = medication.data().nativeAlarmIds;
    if (!Array.isArray(nativeAlarmIds)) continue;
    for (const id of nativeAlarmIds) {
      if (typeof id === 'number' && Number.isInteger(id) && id > 0) reservedIds.add(id);
    }
  }
  for (const appointment of appointments.docs) {
    if (appointment.id === excludeAppointmentId) continue;
    const notificationIds: unknown = appointment.data().notificationIds;
    if (!Array.isArray(notificationIds)) continue;
    for (const id of notificationIds) {
      if (typeof id === 'number' && Number.isInteger(id) && id > 0) reservedIds.add(id);
    }
  }
  return reservedIds;
}

export async function clearAppointmentNotifications(userId: string, appointmentId: string) {
  if (!isAndroidNativePlatform()) return;

  const [pending, delivered] = await Promise.all([
    LocalNotifications.getPending(),
    LocalNotifications.getDeliveredNotifications(),
  ]);
  const belongsToAppointment = (value: unknown) => {
    const metadata = getNotificationMetadata(value);
    const nestedMetadata = getNotificationMetadata(metadata.extra);
    return [metadata, nestedMetadata].some((item) =>
      item.appointmentId === appointmentId
      && (typeof item.userId !== 'string' || item.userId === userId),
    );
  };
  const pendingIds = pending.notifications
    .filter((notification) => belongsToAppointment(notification.extra))
    .map(({ id }) => id);
  if (pendingIds.length > 0) {
    await LocalNotifications.cancel({ notifications: pendingIds.map((id) => ({ id })) });
  }

  const deliveredIds = delivered.notifications
    .filter((notification) =>
      belongsToAppointment(notification.data) || belongsToAppointment(notification.extra),
    )
    .map(({ id }) => id);
  if (deliveredIds.length > 0) {
    await LocalNotifications.removeDeliveredNotificationsById({ ids: deliveredIds });
  }
}

export async function scheduleAppointmentNotifications(
  userId: string,
  appointmentId: string,
  appointment: { doctorName: string; date: string; time: string },
) {
  if (!isAndroidNativePlatform()) return [];

  await clearAppointmentNotifications(userId, appointmentId);
  const at = new Date(`${appointment.date}T${appointment.time}`);
  if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) return [];

  const reservedIds = await getReservedNotificationIds(userId, appointmentId);
  const appointmentKey = JSON.stringify([
    'appointment',
    userId,
    appointmentId,
    appointment.date,
    appointment.time,
  ]);
  const notifications: LocalNotificationSchema[] = [];
  const ids: number[] = [];
  for (let followUpMinute = 0; followUpMinute < 3; followUpMinute += 1) {
    const id = createAppointmentNotificationId(
      `${appointmentKey}:${followUpMinute}`,
      reservedIds,
    );
    ids.push(id);
    notifications.push({
      id,
      title: 'Appointment Reminder',
      body: `Your appointment with ${appointment.doctorName} is scheduled now.`,
      channelId: APPOINTMENT_NOTIFICATION_CHANNEL_ID,
      sound: 'alarm.mp3',
      schedule: {
        at: new Date(at.getTime() + followUpMinute * 60_000),
        allowWhileIdle: true,
      },
      isExactNotification: true,
      isExactMandatory: true,
      ongoing: true,
      autoCancel: false,
      extra: {
        userId,
        appointmentId,
        appointmentName: appointment.doctorName,
        scheduledDate: appointment.date,
        scheduledTime: appointment.time,
        appointmentKey,
      },
    });
  }

  await LocalNotifications.createChannel({
    id: APPOINTMENT_NOTIFICATION_CHANNEL_ID,
    name: 'Appointment Alarms Loud',
    description: 'Loud appointment reminder alarms',
    importance: 5,
    visibility: 1,
    sound: 'alarm.mp3',
    vibration: true,
    lights: true,
  });
  const result = await LocalNotifications.schedule({ notifications });
  return result.notifications.map(({ id }) => id);
}

export async function scheduleAppointmentTestNotification(userId: string) {
  if (!isAndroidNativePlatform()) return;

  const reservedIds = await getReservedNotificationIds(userId);
  const id = createAppointmentNotificationId(
    `appointment-test:${userId}:${Date.now()}:${Math.random()}`,
    reservedIds,
  );
  const at = new Date(Date.now() + 2_000);
  await LocalNotifications.createChannel({
    id: APPOINTMENT_NOTIFICATION_CHANNEL_ID,
    name: 'Appointment Alarms Loud',
    description: 'Loud appointment reminder alarms',
    importance: 5,
    visibility: 1,
    sound: 'alarm.mp3',
    vibration: true,
    lights: true,
  });
  await LocalNotifications.schedule({
    notifications: [{
      id,
      title: 'Test Alarm',
      body: 'Your appointment alarm sound and vibration are working.',
      channelId: APPOINTMENT_NOTIFICATION_CHANNEL_ID,
      sound: 'alarm.mp3',
      schedule: { at, allowWhileIdle: true },
      isExactNotification: true,
      isExactMandatory: true,
      autoCancel: true,
      ongoing: false,
      extra: { userId, testAlarm: true },
    }],
  });
}
