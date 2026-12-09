import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { BellRing, Volume2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/firebase';
import { clearAppointmentNotifications } from '@/services/appointmentNotifications';

const STORAGE_KEY_PREFIX = 'appointment-alarm-triggered:';

type ScheduledAppointment = {
  id: string;
  doctorName: string;
  date: string;
  time: string;
  completed: boolean;
};

type ActiveAppointmentAlarm = {
  key: string;
  userId: string;
  appointmentId: string;
  name: string;
  time: string;
  notificationId?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getLocalDateTime(date: Date) {
  const dateKey = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return { dateKey, time };
}

function formatTime(time: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export default function AppointmentAlarm() {
  const { user } = useAuth();
  const userId = user?.uid;
  const appointmentsRef = useRef<ScheduledAppointment[]>([]);
  const triggeredKeysRef = useRef<Set<string>>(new Set());
  const alarmAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAlarmsRef = useRef<ActiveAppointmentAlarm[]>([]);
  const [historyReady, setHistoryReady] = useState(false);
  const [activeAlarms, setActiveAlarms] = useState<ActiveAppointmentAlarm[]>([]);
  const [error, setError] = useState('');
  const [audioError, setAudioError] = useState('');
  activeAlarmsRef.current = activeAlarms;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const audio = new Audio('/alarm.mp3');
    audio.loop = true;
    audio.preload = 'auto';
    alarmAudioRef.current = audio;
    let unlocked = false;
    const unlockAudio = () => {
      if (unlocked) return;
      unlocked = true;
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      if (!audio.paused) return;
      const wasMuted = audio.muted;
      audio.muted = true;
      void audio.play().then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = wasMuted;
        if (activeAlarmsRef.current.length > 0) {
          audio.loop = true;
          return audio.play();
        }
      }).catch((playError: unknown) => {
        audio.muted = wasMuted;
        console.warn('Appointment alarm audio could not be unlocked.', playError);
      });
    };

    window.addEventListener('click', unlockAudio);
    window.addEventListener('touchstart', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      audio.pause();
      alarmAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    appointmentsRef.current = [];
    setActiveAlarms([]);
    setError('');
    if (!userId) return;

    const appointmentsQuery = query(
      collection(db, 'users', userId, 'appointments'),
      where('userId', '==', userId),
    );
    return onSnapshot(
      appointmentsQuery,
      (snapshot) => {
        appointmentsRef.current = snapshot.docs.flatMap((appointmentDoc) => {
          const data = appointmentDoc.data();
          if (typeof data.doctorName !== 'string' || typeof data.date !== 'string' || typeof data.time !== 'string') {
            return [];
          }
          return [{
            id: appointmentDoc.id,
            doctorName: data.doctorName,
            date: data.date,
            time: data.time,
            completed: data.completed === true,
          }];
        });
        setError('');
      },
      (listenerError) => {
        setError(`Appointment alarms could not load: ${listenerError.message}`);
      },
    );
  }, [userId]);

  useEffect(() => {
    triggeredKeysRef.current = new Set();
    setHistoryReady(false);
    setError('');
    if (!userId) {
      setHistoryReady(true);
      return;
    }

    try {
      const savedKeys = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${userId}`);
      if (savedKeys) {
        const parsed: unknown = JSON.parse(savedKeys);
        if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
          throw new Error('Saved appointment alarm history has an unexpected format.');
        }
        triggeredKeysRef.current = new Set(parsed);
      }
    } catch (storageError) {
      setError(
        `Appointment alarm history could not be read: ${
          storageError instanceof Error ? storageError.message : 'Storage is unavailable.'
        }`,
      );
    } finally {
      setHistoryReady(true);
    }
  }, [userId]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let disposed = false;
    let listenerHandle: { remove: () => Promise<void> } | undefined;
    void LocalNotifications.addListener('localNotificationActionPerformed', ({ notification }) => {
      const metadata = isRecord(notification.extra) ? notification.extra : {};
      const appointmentId = typeof metadata.appointmentId === 'string' ? metadata.appointmentId : '';
      if (!appointmentId || metadata.testAlarm === true) return;

      const notificationUserId = typeof metadata.userId === 'string' ? metadata.userId : userId;
      if (userId && notificationUserId && notificationUserId !== userId) return;
      const date = typeof metadata.scheduledDate === 'string' ? metadata.scheduledDate : getLocalDateTime(new Date()).dateKey;
      const time = typeof metadata.scheduledTime === 'string' && /^\d{2}:\d{2}$/.test(metadata.scheduledTime)
        ? metadata.scheduledTime
        : getLocalDateTime(new Date()).time;
      const alarmKey = typeof metadata.appointmentKey === 'string'
        ? metadata.appointmentKey
        : JSON.stringify(['appointment', notificationUserId, appointmentId, date, time]);
      const alarmUserId = notificationUserId ?? '';
      const appointment = appointmentsRef.current.find(({ id }) => id === appointmentId);
      const activeAlarm: ActiveAppointmentAlarm = {
        key: alarmKey,
        userId: alarmUserId,
        appointmentId,
        name: appointment?.doctorName
          ?? (typeof metadata.appointmentName === 'string' ? metadata.appointmentName : notification.title),
        time,
        notificationId: notification.id,
      };

      setActiveAlarms((alarms) => alarms.some(({ key }) => key === alarmKey)
        ? alarms.map((alarm) => alarm.key === alarmKey ? { ...alarm, notificationId: notification.id } : alarm)
        : [...alarms, activeAlarm]);
      if (alarmUserId) {
        triggeredKeysRef.current.add(alarmKey);
        try {
          window.localStorage.setItem(
            `${STORAGE_KEY_PREFIX}${alarmUserId}`,
            JSON.stringify([...triggeredKeysRef.current]),
          );
        } catch (storageError) {
          setError(
            `Appointment alarm history could not be saved: ${
              storageError instanceof Error ? storageError.message : 'Storage is unavailable.'
            }`,
          );
        }
        void clearAppointmentNotifications(alarmUserId, appointmentId).catch((cancelError: unknown) => {
          setError(`Follow-up appointment alarms could not be cancelled: ${
            cancelError instanceof Error ? cancelError.message : 'Please try again.'
          }`);
        });
      }
    }).then((handle) => {
      if (disposed) {
        void handle.remove().catch((removeError: unknown) => {
          console.warn('Appointment notification listener could not be removed.', removeError);
        });
      } else {
        listenerHandle = handle;
      }
    }).catch((listenerError: unknown) => {
      setError(`Appointment notification actions could not be loaded: ${
        listenerError instanceof Error ? listenerError.message : 'Please try again.'
      }`);
    });

    return () => {
      disposed = true;
      if (listenerHandle) {
        void listenerHandle.remove().catch((removeError: unknown) => {
          console.warn('Appointment notification listener could not be removed.', removeError);
        });
      }
    };
  }, [userId]);

  useEffect(() => {
    if (!userId || !historyReady) return;

    const checkAppointments = () => {
      const { dateKey, time } = getLocalDateTime(new Date());
      const newlyTriggered: ActiveAppointmentAlarm[] = [];
      for (const appointment of appointmentsRef.current) {
        if (appointment.completed || appointment.date !== dateKey || appointment.time !== time) continue;

        const key = JSON.stringify(['appointment', userId, appointment.id, dateKey, time]);
        if (triggeredKeysRef.current.has(key)) continue;
        triggeredKeysRef.current.add(key);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          try {
            if (window.Notification.permission === 'granted') {
              new window.Notification('Appointment Reminder', {
                body: `It is time for your appointment with ${appointment.doctorName}.`,
                tag: key,
              });
            }
          } catch (notificationError) {
            console.warn('Appointment notification could not be displayed.', notificationError);
          }
        }
        newlyTriggered.push({
          key,
          userId,
          appointmentId: appointment.id,
          name: appointment.doctorName,
          time,
        });
      }

      if (newlyTriggered.length === 0) return;
      setActiveAlarms((alarms) => [...alarms, ...newlyTriggered]);
      try {
        window.localStorage.setItem(
          `${STORAGE_KEY_PREFIX}${userId}`,
          JSON.stringify([...triggeredKeysRef.current]),
        );
        setError('');
      } catch (storageError) {
        setError(
          `Appointment alarm history could not be saved: ${
            storageError instanceof Error ? storageError.message : 'Storage is unavailable.'
          }`,
        );
      }
    };

    checkAppointments();
    const intervalId = window.setInterval(checkAppointments, 10_000);
    return () => window.clearInterval(intervalId);
  }, [historyReady, userId]);

  useEffect(() => {
    if (activeAlarms.length === 0) {
      setAudioError('');
      const audio = alarmAudioRef.current;
      if (audio) {
        audio.pause();
        audio.currentTime = 0;
        audio.loop = true;
      }
      return;
    }

    const audio = alarmAudioRef.current;
    if (!audio) {
      setAudioError('Appointment alarm audio is unavailable in this browser.');
      return;
    }
    audio.loop = true;
    audio.currentTime = 0;
    void audio.play().then(() => {
      setAudioError('');
    }).catch((playError: unknown) => {
      setAudioError(`Appointment alarm audio could not start: ${
        playError instanceof Error ? playError.message : 'Please enable sound.'
      }`);
    });
    return () => {
      audio.pause();
      audio.currentTime = 0;
    };
  }, [activeAlarms.length]);

  const dismissAlarm = (alarm: ActiveAppointmentAlarm) => {
    setActiveAlarms((alarms) => alarms.filter(({ key }) => key !== alarm.key));
    void clearAppointmentNotifications(alarm.userId, alarm.appointmentId).catch((cancelError: unknown) => {
      setError(`Appointment alarms could not be cancelled: ${
        cancelError instanceof Error ? cancelError.message : 'Please try again.'
      }`);
    });
  };

  if (activeAlarms.length === 0 && !error && !audioError) return null;

  return (
    <>
      {activeAlarms.length > 0 && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#4a4540]/45 p-4 backdrop-blur-sm">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="appointment-alarm-title"
            aria-live="assertive"
            className="w-full max-w-lg rounded-3xl border border-[#e9ded5] bg-[#fbf5f0] p-6 shadow-2xl sm:p-8"
          >
            <div className="mb-5 flex items-center gap-3">
              <span className="inline-flex rounded-2xl bg-[#f7e8e0] p-3 text-[#c97b76]">
                <BellRing className="h-6 w-6" />
              </span>
              <div>
                <h2 id="appointment-alarm-title" className="font-display text-xl font-medium text-[#4a4540]">
                  Appointment reminder
                </h2>
                <p className="mt-1 text-sm font-light text-[#6b655d]">
                  {activeAlarms.length === 1 ? 'It is time for your appointment.' : 'It is time for your appointments.'}
                </p>
              </div>
            </div>

            <ul className="space-y-3">
              {activeAlarms.map((alarm) => (
                <li
                  key={alarm.key}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e9ded5] bg-white/80 p-4"
                >
                  <div className="min-w-0">
                    <p className="break-words font-display text-lg font-medium text-[#4a4540]">{alarm.name}</p>
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-[#c97b76]">
                      <Volume2 className="h-4 w-4" />
                      {formatTime(alarm.time)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissAlarm(alarm)}
                    className="rounded-full bg-[#c97b76] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#b96d68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2"
                  >
                    Dismiss
                  </button>
                </li>
              ))}
            </ul>

            {audioError && (
              <p role="alert" className="mt-4 rounded-xl border border-[#e8a5a0]/40 bg-[#fff4f1] p-3 text-sm text-[#9c514c]">
                {audioError}
              </p>
            )}
          </section>
        </div>
      )}

      {(error || (audioError && activeAlarms.length === 0)) && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-[110] max-w-md space-y-1 rounded-2xl border border-[#e8a5a0]/40 bg-[#fff4f1] p-4 text-sm text-[#9c514c] shadow-lg"
        >
          {error && <p>{error}</p>}
          {audioError && activeAlarms.length === 0 && <p>{audioError}</p>}
        </div>
      )}
    </>
  );
}
