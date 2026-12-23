import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Alert, Platform, Modal, KeyboardAvoidingView, TextInput,
  Animated, Linking
} from 'react-native';
import { Audio } from 'expo-av';
import { CustomImage as Image } from '../../../../src/components/common/CustomImage';
import { CustomButton } from '../../../../src/components/common/CustomButton';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../../../constants/color';
import { fonts } from '../../../../constants/font';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import { fetchOnrunningBookings, completeSessionBooking, selectOnrunningBookings, selectBookingLoading, selectActiveShift, endDailyShift } from '../../../../src/redux/slices/bookingSlice';
import { sendEndOtpApi } from '../../../../src/services/bookingService';
import audioHeartbeatService from '../../../../src/services/audioHeartbeatService';
import { useAlert } from '../../../../src/contexts/AlertContext';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo } from 'react';
import { promptAndStartCall } from '../../../../src/utils/callLauncher';
import { resolveParentName, resolveParentPhone, getCleanPhoneNumber } from '../../../../src/utils/parentHelper';
import supportService from '../../../../src/services/support.service';
import { resolveChildName, resolveChildAge, resolveChildPhoto } from '../../../../src/utils/childHelper';
import { resolveBookingDateAndSchedule, resolveBookingAddress, resolveBookingDistance } from '../../../../src/utils/bookingHelper';

// ── Dummy Active Context ───────────────────────────────────────────────────
export default function ServiceScreen() {
  const router = useRouter();
  
  const dispatch = useDispatch();
  const { showAlert } = useAlert();
  const onrunningBookings = useSelector(selectOnrunningBookings);
  const isLoading = useSelector(selectBookingLoading);
  const activeShift = useSelector(selectActiveShift);

  useFocusEffect(
    useCallback(() => {
      console.log(`[ServiceScreen:${Platform.OS}] Focus -> fetching onrunning bookings`);
      dispatch(fetchOnrunningBookings());
    }, [dispatch])
  );

  // Diagnostic JS-thread stall watchdog (logs only if JS event loop blocks > 500ms)
  useEffect(() => {
    let lastTick = Date.now();
    const watchdog = setInterval(() => {
      const now = Date.now();
      const drift = now - lastTick - 250;
      if (drift > 500) {
        console.warn(
          `[ServiceScreen:Watchdog:${Platform.OS}] ⚠️ JS thread stalled for ${drift}ms (isRecording=${audioHeartbeatService.isRecordingActive})`
        );
      }
      lastTick = now;
    }, 250);
    return () => clearInterval(watchdog);
  }, []);

  const ACTIVE_JOB = useMemo(() => {
    // ── MULTI-DAY SHIFT FLOW ──
    if (activeShift) {
       const parentBooking = onrunningBookings.find(b => b._id === (activeShift.bookingId?._id || activeShift.bookingId));
       if (!parentBooking) return null;
       const { dateStr, timeStr, startTimeStr, totalHoursStr } = resolveBookingDateAndSchedule(parentBooking, activeShift);
       const addressInfo = resolveBookingAddress(parentBooking.address);
       
       return {
         id: parentBooking._id,
         isShift: true,
         shiftId: activeShift._id,
         parentId: parentBooking.parentId?._id || parentBooking.parentId,
         isFinalShift: activeShift.shiftNumber === activeShift.totalShifts,
         childName: resolveChildName(parentBooking.childIds, 'Child'),
         childAge: resolveChildAge(parentBooking.childIds) || '',
         childPhoto: resolveChildPhoto(parentBooking.childIds),
         childPhotoUrl: parentBooking.childIds?.[0]?.photo || null,
         parentName: resolveParentName(parentBooking.parentId, parentBooking.contactNumber),
         parentPhone: resolveParentPhone(parentBooking.parentId, parentBooking.contactNumber),
         parentPhoto: parentBooking.parentId?.profileImage?.url || parentBooking.parentId?.profileImage || require('../../../../assets/icons/nanny-image.svg'),
         address: addressInfo.formattedFullAddress,
         addressDetails: addressInfo,
         distance: resolveBookingDistance(parentBooking) || '',
         startTime: startTimeStr,
         totalHours: totalHoursStr,
         childNotes: parentBooking.parentNotes || '',
         date: dateStr,
         time: timeStr,
         startDateTime: parentBooking.startDateTime,
         endDateTime: parentBooking.endDateTime,
         hasAudioRecording: Boolean(parentBooking?.hasAudioRecording ?? activeShift?.bookingId?.hasAudioRecording ?? false),
       };
    }

    // ── CLASSIC SINGLE-DAY FLOW ──
    if (!onrunningBookings || onrunningBookings.length === 0) return null;
    const booking = onrunningBookings[0];
    const { dateStr, timeStr, startTimeStr, totalHoursStr } = resolveBookingDateAndSchedule(booking);
    const addressInfo = resolveBookingAddress(booking.address);
    
    return {
      id: booking._id,
      parentId: booking.parentId?._id || booking.parentId,
      childName: resolveChildName(booking.childIds, 'Child'),
      childAge: resolveChildAge(booking.childIds) || '',
      childPhoto: resolveChildPhoto(booking.childIds),
      childPhotoUrl: booking.childIds?.[0]?.photo || null,
      parentName: resolveParentName(booking.parentId, booking.contactNumber),
      parentPhone: resolveParentPhone(booking.parentId, booking.contactNumber),
      parentPhoto: booking.parentId?.profileImage?.url || booking.parentId?.profileImage || require('../../../../assets/icons/nanny-image.svg'),
      address: addressInfo.formattedFullAddress,
      addressDetails: addressInfo,
      distance: resolveBookingDistance(booking) || '',
      startTime: startTimeStr,
      totalHours: totalHoursStr,
      childNotes: booking.parentNotes || '',
      date: dateStr,
      time: timeStr,
      startDateTime: booking.startDateTime,
      endDateTime: booking.endDateTime,
      hasAudioRecording: Boolean(booking?.hasAudioRecording ?? false),
    };
  }, [onrunningBookings, activeShift]);

  // ── State ──────────────────────────────────────────────────────────────────
  const [micPermissionGranted, setMicPermissionGranted] = useState(false);
  const [heartbeatState, setHeartbeatState] = useState({
    status: 'idle',
    intervalMins: 5,
    durationSecs: 30,
    remainingSecs: 0,
    isRecording: false,
    secondsElapsed: 0,
  });
  const isRecording = heartbeatState.status === 'recording' || heartbeatState.isRecording;

  // ── Periodic Audio Heartbeat Lifecycle ─────────────────────────────────────
  // Subscribe to live audio heartbeat updates across the session (synced with top banner)
  useEffect(() => {
    const unsubscribe = audioHeartbeatService.subscribe((state) => {
      setHeartbeatState((prev) => ({ ...prev, ...state }));
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const sessionId = activeShift?._id || ACTIVE_JOB?.shiftId || ACTIVE_JOB?.id;
    const isAudioRecordingOpted = Boolean(ACTIVE_JOB?.hasAudioRecording);
    if (sessionId && isAudioRecordingOpted) {
      console.log('[ServiceScreen] 🎙️ Starting periodic audio heartbeat for session:', sessionId);
      audioHeartbeatService.start(sessionId);
    } else {
      if (sessionId && !isAudioRecordingOpted) {
        console.log('[ServiceScreen] ℹ️ Session active, but audio recording was not opted by parent:', sessionId);
      }
      audioHeartbeatService.stop();
    }
    // Do NOT stop on component unmount so heartbeat keeps running when nanny switches tabs
  }, [activeShift?._id, ACTIVE_JOB?.shiftId, ACTIVE_JOB?.id, ACTIVE_JOB?.hasAudioRecording]);
  
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showSosModal, setShowSosModal] = useState(false);
  const [supportContact, setSupportContact] = useState({
    supportContactNumber: '',
    emergencyContactNumber: '112',
  });
  const [otp, setOtp] = useState(['', '', '', '']);

  const loadSupportContact = useCallback(async () => {
    try {
      const res = await supportService.getSupportContact();
      const data = res?.data?.data || res?.data || {};
      setSupportContact({
        supportContactNumber: data.supportContactNumber || '',
        emergencyContactNumber: data.emergencyContactNumber || '112',
      });
    } catch (err) {
      console.warn('[ServiceScreen] Failed to fetch support contact:', err?.message);
    }
  }, []);

  useEffect(() => {
    loadSupportContact();
  }, [loadSupportContact]);

  useEffect(() => {
    if (showSosModal) {
      loadSupportContact();
    }
  }, [showSosModal, loadSupportContact]);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);
  const [maskedPhone, setMaskedPhone] = useState('');
  const [otpFeedback, setOtpFeedback] = useState(null);
  const otpRefs = useRef([]);

  const safeShowAlertAfterModal = useCallback((title, message, buttons) => {
    setTimeout(() => {
      showAlert(title, message, buttons);
    }, Platform.OS === 'ios' ? 350 : 0);
  }, [showAlert]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const interval = setInterval(() => {
      setResendTimer((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [resendTimer]);

  const sendEndOtpToParent = async () => {
    if (!ACTIVE_JOB || sendingOtp) return;
    try {
      setSendingOtp(true);
      setOtpFeedback(null);
      const res = await sendEndOtpApi(ACTIVE_JOB.id, ACTIVE_JOB.shiftId);
      const phone = res?.data?.data?.maskedPhone;
      if (phone) {
        setMaskedPhone(phone);
      }
      setResendTimer(45);
      setOtpFeedback({
        type: 'info',
        text: `Code Sent! A 4-digit completion code was sent to the parent's mobile ${phone ? `(${phone})` : ''} via SMS.`,
      });
    } catch (err) {
      setOtpFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Could not send completion code to parent.',
      });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleOpenEndOtpModal = async () => {
    if (!ACTIVE_JOB) return;
    console.log(`[ServiceScreen:${Platform.OS}] Opening OTP modal & sending end OTP`);
    setOtpFeedback(null);
    setShowOtpModal(true);
    setOtp(['', '', '', '']);
    await sendEndOtpToParent();
  };

  // ── Timer & Wave States ───────────────────────────────────────────────────
  const [timeLeft, setTimeLeft] = useState(120); // 2 minutes countdown
  const [elapsed, setElapsed] = useState(0);     // Total elapsed
  
  // 15 separate animated values for the audio waves
  const waves = useRef(Array.from({ length: 15 }).map(() => new Animated.Value(4))).current;

  // ── Timers & Animations ──────────────────────────────────────────────────
  useEffect(() => {
    const timerInterval = setInterval(() => {
      if (ACTIVE_JOB) {
        const startTimestamp = new Date(ACTIVE_JOB.startDateTime).getTime();
        const endTimestamp = new Date(ACTIVE_JOB.endDateTime).getTime();
        const now = Date.now();
        
        const elapsedSec = Math.max(0, Math.floor((now - startTimestamp) / 1000));
        const remSec = Math.max(0, Math.floor((endTimestamp - now) / 1000));
        
        setElapsed(elapsedSec);
        setTimeLeft(remSec);
      }
    }, 1000);

    return () => clearInterval(timerInterval);
  }, [ACTIVE_JOB]);

  useEffect(() => {
    let waveInterval;
    if (isRecording) {
      console.log(`[ServiceScreen:${Platform.OS}] Wave animation START (15 bars @ 200ms, useNativeDriver=false)`);
      waveInterval = setInterval(() => {
        waves.forEach((wave) => {
          Animated.timing(wave, {
            toValue: Math.random() * 20 + 8, // Random height 8-28
            duration: 200,
            useNativeDriver: false,
          }).start();
        });
      }, 200);
    } else {
      console.log(`[ServiceScreen:${Platform.OS}] Wave animation STOP`);
      waves.forEach((wave) => {
        Animated.timing(wave, {
          toValue: 4, // Drop to baseline
          duration: 250,
          useNativeDriver: false,
        }).start();
      });
    }
    return () => clearInterval(waveInterval);
  }, [isRecording]);

  const formatTime = (totalSeconds) => {
    let h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    
    if (h >= 24) {
      const d = Math.floor(h / 24);
      const remainingHours = h % 24;
      return `${d}d, ${remainingHours}h, ${m}m`;
    }
    
    if (h > 0) return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const formatElapsedTime = (totalSeconds) => {
    let h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    
    if (h >= 24) {
      const d = Math.floor(h / 24);
      const remainingHours = h % 24;
      return `${d}d, ${remainingHours}h, ${m}m`;
    }
    
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // ── Permissions ────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        console.log(`[ServiceScreen:${Platform.OS}] Requesting Audio.requestPermissionsAsync()`);
        const { status } = await Audio.requestPermissionsAsync();
        const granted = status === 'granted';
        console.log(`[ServiceScreen:${Platform.OS}] Audio permission status=${status}`);
        setMicPermissionGranted(granted);
        if (granted) {
          const sessionId = activeShift?._id || ACTIVE_JOB?.shiftId || ACTIVE_JOB?.id;
          const isAudioRecordingOpted = Boolean(ACTIVE_JOB?.hasAudioRecording);
          if (sessionId && isAudioRecordingOpted && !audioHeartbeatService.isRecordingActive && !audioHeartbeatService.activeShiftId) {
            console.log(`[ServiceScreen:${Platform.OS}] Starting audioHeartbeatService from permission effect for`, sessionId);
            audioHeartbeatService.start(sessionId, (state) => {
              setHeartbeatState((prev) => ({ ...prev, ...state }));
            });
          }
        }
      } catch (err) {
        console.warn('[ServiceScreen] Permission error:', err);
        setMicPermissionGranted(false);
      }
    })();
  }, [activeShift?._id, ACTIVE_JOB?.shiftId, ACTIVE_JOB?.id, ACTIVE_JOB?.hasAudioRecording]);

  const toggleRecording = () => {
    if (!micPermissionGranted) {
      showAlert('Permission Denied', 'Microphone access is not granted. Please enable it in Settings.');
      return;
    }
    if (isRecording) {
      showAlert('Recording Active', 'Audio safety clip is actively recording.');
    } else {
      audioHeartbeatService.triggerManualSample();
    }
  };

  // ── OTP Handlers ──────────────────────────────────────────────────────────
  const handleOtpChange = (text, index) => {
    const numeric = text.replace(/[^0-9]/g, '');
    const newOtp = [...otp];
    newOtp[index] = numeric;
    setOtp(newOtp);
    if (numeric && index < 3) otpRefs.current[index + 1]?.focus();
  };

  const handleOtpKeyPress = (e, index) => {
    if (e.nativeEvent.key === 'Backspace' && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleCompleteService = async () => {
    // For Multi-Day (Daily Shift), no OTP is technically meant to be required for Clock Out,
    // but preserving the UI structure if so.
    const enteredOtp = otp.join('');
    if (enteredOtp.length < 4) {
      setOtpFeedback({
        type: 'error',
        text: 'Please enter the 4-digit completion code provided by the parent.',
      });
      return;
    }
    
    if (!ACTIVE_JOB) return;
    setOtpFeedback(null);
    
    try {
      if (ACTIVE_JOB.isShift) {
        // Multi-Day / Shift completion flow
        const resultAction = await dispatch(endDailyShift({ shiftId: ACTIVE_JOB.shiftId, otp: enteredOtp }));
        if (endDailyShift.fulfilled.match(resultAction)) {
           audioHeartbeatService.stop();
           setShowOtpModal(false);
           setOtp(['', '', '', '']);
           setOtpFeedback(null);
           setTimeout(() => {
             setShowSuccessModal(true);
           }, Platform.OS === 'ios' ? 350 : 0);
           if (resultAction.payload.isFullyCompleted) {
              // Master Booking is done
           }
        } else {
           setOtpFeedback({
             type: 'error',
             text: resultAction.payload || 'Incorrect completion code or failed to complete daily shift.',
           });
        }
      } else {
        // Classic Session flow
        const resultAction = await dispatch(completeSessionBooking({ id: ACTIVE_JOB.id, otp: enteredOtp }));
        if (completeSessionBooking.fulfilled.match(resultAction)) {
            audioHeartbeatService.stop();
            setShowOtpModal(false);
            setOtp(['', '', '', '']);
            setOtpFeedback(null);
            setTimeout(() => {
              setShowSuccessModal(true);
            }, Platform.OS === 'ios' ? 350 : 0);
        } else {
            setOtpFeedback({
              type: 'error',
              text: resultAction.payload || 'Incorrect completion code',
            });
        }
      }
    } catch(e) {
      setOtpFeedback({
        type: 'error',
        text: 'Unexpected error finalizing service.',
      });
    }
  };

  // ── Helper to render sound waves visually ─────────────────────────────────
  const renderSoundWaves = () => {
    return waves.map((waveHeight, i) => (
      <Animated.View
        key={i}
        style={[
          styles.waveBar,
          {
            height: waveHeight,
            opacity: isRecording ? 1 : 0.4,
          }
        ]}
      />
    ));
  };


  return (
    <View style={styles.container}>
      {!ACTIVE_JOB ? (
         <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontFamily: fonts.rubik, color: colors.description }}>No Active Service Running.</Text>
         </View>
      ) : (
      <>
      <ScrollView contentContainerStyle={styles.scrollContent} bounces={false}>
        
        {/* ── TOP CARD: Child Info ────────────────────────────────────────── */}
        <View style={styles.card}>
          <View style={styles.profileRow}>
            <View style={styles.profileSection}>
              <Image source={ACTIVE_JOB.childPhoto} style={styles.avatar} contentFit="cover" />
              <View>
                <Text style={styles.name}>{ACTIVE_JOB.childName}</Text>
                <Text style={styles.age}>{ACTIVE_JOB.childAge}</Text>
              </View>
            </View>
            <TouchableOpacity style={styles.detailsBtn} onPress={() => router.push({
              pathname: '/(main)/booking-details',
              params: {
                id: ACTIVE_JOB.id,
                parentId: ACTIVE_JOB.parentId,
                parentName: ACTIVE_JOB.parentName,
                parentPhone: ACTIVE_JOB.parentPhone,
                parentPhoto: ACTIVE_JOB.parentPhoto,
                address: ACTIVE_JOB.address,
                addressDetails: JSON.stringify(ACTIVE_JOB.addressDetails || {}),
                distance: ACTIVE_JOB.distance,
                childName: ACTIVE_JOB.childName,
                childAge: ACTIVE_JOB.childAge,
                childPhoto: ACTIVE_JOB.childPhotoUrl || ACTIVE_JOB.childPhoto,
                childNotes: ACTIVE_JOB.childNotes,
                date: ACTIVE_JOB.date,
                time: ACTIVE_JOB.time,
              }
            })}>
              <Text style={styles.detailsText}>Details</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.primary} />
            </TouchableOpacity>
          </View>
          
          <View style={styles.pillsRow}>
            <View style={styles.pill}>
              <View style={styles.onlineDot} />
              <Text style={styles.pillText}>Start: {ACTIVE_JOB.startTime}</Text>
            </View>
            <View style={styles.pillSecondary}>
              <Text style={styles.pillTextSecondary}>Total: {ACTIVE_JOB.totalHours}</Text>
            </View>
          </View>
        </View>

        {/* ── CENTRAL TIMER RING ──────────────────────────────────────────── */}
        <View style={styles.timerRingContainer}>
          <View style={styles.outerRing}>
            <View style={styles.innerCircle}>
              <Text style={styles.timeLabel}>Time Remaining</Text>
              <Text 
                style={styles.bigTime}
                adjustsFontSizeToFit={true}
                numberOfLines={1}
              >
                {formatTime(timeLeft)}
              </Text>
              <Text style={styles.elapsedText}>Time spent: {formatElapsedTime(elapsed)}</Text>
            </View>
          </View>
        </View>

        {/* ── VOICE RECORDING WIDGET ──────────────────────────────────────── */}
        {/* {ACTIVE_JOB?.hasAudioRecording ? (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={async () => {
              if (!micPermissionGranted) {
                const granted = await audioHeartbeatService.requestPermissions();
                setMicPermissionGranted(granted);
                if (granted) {
                  const sessionId = activeShift?._id || ACTIVE_JOB?.shiftId || ACTIVE_JOB?.id;
                  if (sessionId) {
                    audioHeartbeatService.start(sessionId, (state) => setHeartbeatState((prev) => ({ ...prev, ...state })));
                  }
                }
                return;
              }
              if (isRecording) {
                showAlert('Recording Sample', 'Audio safety check-in is actively recording right now.');
              } else {
                showAlert(
                  'Periodic Safety Check-in',
                  `Voice check-ins are recorded automatically every ${heartbeatState.intervalMins || 30} minutes. Would you like to record a sample now?`,
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Record Now', onPress: () => audioHeartbeatService.triggerManualSample() },
                  ]
                );
              }
            }}
            style={styles.recordingArea}
          >
            <Text style={styles.recordingStatusLabel}>
              Voice Recording is <Text style={{ color: isRecording ? colors.error : '#4CAF50', fontWeight: 'bold' }}>
                {isRecording
                  ? `RECORDING SAMPLE (${heartbeatState.secondsElapsed || 0}s / ${heartbeatState.durationSecs || 30}s)`
                  : heartbeatState.status === 'uploading'
                  ? 'SYNCING...'
                  : 'ON (PERIODIC)'}
              </Text>
            </Text>
            {heartbeatState.status === 'idle' && (heartbeatState.remainingSecs || 0) > 0 && (
              <Text style={{ fontSize: 11, color: colors.description, textAlign: 'center', marginTop: 2, marginBottom: 6 }}>
                Periodic safety sample every {heartbeatState.intervalMins}m • Next in: {Math.floor((heartbeatState.remainingSecs || 0) / 60)}m {(heartbeatState.remainingSecs || 0) % 60}s
              </Text>
            )}

            <View style={styles.audioControlBox}>
              <View style={[styles.micIconBox, !isRecording && styles.micIconBoxOff]}>
                <Ionicons name={isRecording ? "mic" : "mic-off"} size={28} color={isRecording ? colors.error : colors.white} />
              </View>
              
              <View style={styles.wavesContainer}>
                {renderSoundWaves()}
              </View>
            </View>
          </TouchableOpacity>
        ) : (
          <View style={[styles.recordingArea, { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0', borderWidth: 1, paddingVertical: 14 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 4 }}>
              <Ionicons name="mic-off-outline" size={20} color="#64748B" />
              <Text style={{ fontSize: 14, fontFamily: fonts.semiBold, color: '#475569' }}>
                Voice Recording is <Text style={{ color: '#64748B', fontWeight: 'bold' }}>OFF</Text>
              </Text>
            </View>
            <Text style={{ fontSize: 11, color: '#94A3B8', textAlign: 'center', paddingHorizontal: 12 }}>
              Standard Session • Safety audio add-on was not selected by parent during booking
            </Text>
          </View>
        )} */}

        {/* ── SOS EMERGENCY BUTTON ─────────────────────────────────────────── */}
        <TouchableOpacity style={styles.sosButton} onPress={() => setShowSosModal(true)}>
          <Ionicons name="shield-checkmark" size={24} color={colors.white} />
          <Text style={styles.sosButtonText}>SOS Emergency</Text>
        </TouchableOpacity>

        {/* ── NOTE FROM PARENT ───────────────────────────────────────────── */}
        <View style={styles.noteCard}>
          <Text style={styles.noteTitle}>Note from Parent</Text>
          <Text style={styles.noteText}>{ACTIVE_JOB.childNotes}</Text>
        </View>

        {/* ── SERVICE COMPLETED TRIGGER ──────────────────────────────────── */}
        <CustomButton
          title={ACTIVE_JOB.isShift
            ? (ACTIVE_JOB.isFinalShift ? "Complete Final Booking" : "End Today's Shift") 
            : "Service Completed"}
          onPress={handleOpenEndOtpModal}
          style={{
            marginTop: 20,
            marginBottom: 20,
            borderRadius: 30,
            backgroundColor: colors.primary // using primary color distinct from purple
          }}
        />

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* ── OTP SERVICE COMPLETION MODAL ───────────────────────────────── */}
      <Modal
        visible={showOtpModal}
        transparent
        animationType="slide"
        onRequestClose={() => { setShowOtpModal(false); setOtp(['', '', '', '']); }}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalSheet}>
            <View style={styles.dragIndicator} />

            <View style={styles.modalIconRow}>
              <View style={[styles.modalIconBox, { backgroundColor: '#FBE4A1' }]}>
                <Ionicons name="checkmark-done" size={28} color={colors.primary} />
              </View>
            </View>

            <Text style={styles.modalTitle}>Complete the Session</Text>
            <Text style={styles.modalSub}>
              Ask <Text style={{ fontFamily: fonts.rubikBold, color: colors.primary }}>
                {ACTIVE_JOB.parentName || 'the parent'}
              </Text> for the final 4-digit completion code sent to their mobile {maskedPhone ? `(${maskedPhone})` : ''} to securely close this session.
            </Text>

            {otpFeedback?.text ? (
              <View
                style={{
                  backgroundColor: otpFeedback.type === 'error' ? '#FEE2E2' : '#E8F5E9',
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  marginBottom: 14,
                  width: '100%',
                }}
              >
                <Text
                  style={{
                    fontFamily: fonts.rubik,
                    fontSize: 12,
                    textAlign: 'center',
                    color: otpFeedback.type === 'error' ? '#B91C1C' : '#1B5E20',
                  }}
                >
                  {otpFeedback.text}
                </Text>
              </View>
            ) : null}

            <View style={styles.otpRow}>
              {otp.map((digit, idx) => (
                <TextInput
                  key={idx}
                  ref={(r) => (otpRefs.current[idx] = r)}
                  style={[styles.otpInput, digit ? styles.otpInputFilled : null]}
                  maxLength={1}
                  keyboardType="number-pad"
                  value={digit}
                  onChangeText={(t) => handleOtpChange(t, idx)}
                  onKeyPress={(e) => handleOtpKeyPress(e, idx)}
                />
              ))}
            </View>

            <TouchableOpacity
              style={styles.resendBtnRow}
              onPress={sendEndOtpToParent}
              disabled={resendTimer > 0 || sendingOtp}
            >
              <Text style={styles.resendPrompt}>Didn't receive code? </Text>
              <Text style={[styles.resendAction, (resendTimer > 0 || sendingOtp) && { opacity: 0.5 }]}>
                {sendingOtp ? 'Sending...' : 'Resend to Parent'}
              </Text>
              {resendTimer > 0 && (
                <Text style={styles.resendPrompt}> in {resendTimer}s</Text>
              )}
            </TouchableOpacity>

            <CustomButton
              title="Verify & End Service"
              onPress={handleCompleteService}
              disabled={otp.some((digit) => !digit)}
              style={{
                borderRadius: 30,
                marginBottom: 14,
                backgroundColor: colors.primary
              }}
            />

            <TouchableOpacity style={styles.cancelLink} onPress={() => { setShowOtpModal(false); setOtp(['', '', '', '']); }}>
              <Text style={styles.cancelText}>Resume Service</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── SUCCESS MODAL ──────────────────────────────────────────────── */}
      <Modal
        visible={showSuccessModal}
        transparent
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalOverlayCenter}>
          <View style={styles.modalSheetCenter}>
            <View style={[styles.modalIconBoxCenter, { backgroundColor: '#E8F5E9' }]}>
              <Ionicons name="checkmark-circle" size={40} color="#4CAF50" />
            </View>
            <Text style={styles.modalTitleCenter}>Service Completed!</Text>
            <Text style={styles.modalSubCenter}>
              You have successfully completed this session. Returning to the Job Board.
            </Text>

            <CustomButton
              title="Back to Job Board"
              onPress={() => {
                console.log(`[ServiceScreen:${Platform.OS}] Closing success modal & navigating to requests`);
                setShowSuccessModal(false);
                setTimeout(() => {
                  router.replace('/(main)/(tabs)/requests');
                }, Platform.OS === 'ios' ? 250 : 0);
              }}
              style={{ borderRadius: 30, width: '100%', backgroundColor: colors.primary }}
            />
          </View>
        </View>
      </Modal>

      {/* ── SOS EMERGENCY MODAL ──────────────────────────────────────────────── */}
      <Modal
        visible={showSosModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSosModal(false)}
      >
        <View style={styles.sosModalOverlay}>
          <View style={styles.sosModalSheet}>
            <View style={styles.sosDragIndicator} />
            <Text style={styles.sosModalTitle}>Emergency SOS</Text>
            <Text style={styles.sosModalSub}>
              Select who you need to contact urgently. Local authorities will be dispatched if you call emergency services.
            </Text>

            <TouchableOpacity 
              style={[styles.sosActionBtn, { backgroundColor: '#E53935' }]} 
              onPress={() => {
                setShowSosModal(false);
                const emergencyNum = (supportContact.emergencyContactNumber || '112').replace(/[^\d+]/g, '') || '112';
                Linking.openURL(`tel:${emergencyNum}`).catch(() => {
                  showAlert('Call Failed', 'Could not open phone dialer on this device.');
                });
              }}
            >
              <Ionicons name="warning-outline" size={24} color={colors.white} />
              <View style={{ marginLeft: 16 }}>
                <Text style={styles.sosActionTitleLight}>Call Emergency</Text>
                <Text style={styles.sosActionSubLight}>
                  Police / Ambulance ({supportContact.emergencyContactNumber || '112'})
                </Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity 
              style={[styles.sosActionBtn, { backgroundColor: '#F3F4F6', borderWidth: 1, borderColor: '#EAEAEA' }]} 
              onPress={() => {
                setShowSosModal(false);
                promptAndStartCall({
                  router,
                  receiverId: ACTIVE_JOB.parentId,
                  receiverName: ACTIVE_JOB.parentName,
                  receiverPhoto: ACTIVE_JOB.parentPhoto,
                  bookingId: ACTIVE_JOB.id,
                  phone: ACTIVE_JOB.parentPhone,
                });
              }}
            >
              <Ionicons name="call-outline" size={24} color={colors.primary} />
              <View style={{ marginLeft: 16 }}>
                <Text style={styles.sosActionTitleDark}>Call Parent</Text>
                <Text style={styles.sosActionSubDark}>{ACTIVE_JOB.parentName}{ACTIVE_JOB.parentPhone ? ` (${ACTIVE_JOB.parentPhone})` : ''}</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity 
              style={[styles.sosActionBtn, { backgroundColor: '#F3F4F6', borderWidth: 1, borderColor: '#EAEAEA', marginBottom: 24 }]} 
              onPress={() => {
                setShowSosModal(false);
                const rawSupport = supportContact.supportContactNumber;
                if (!rawSupport) {
                  safeShowAlertAfterModal(
                    'Support Unavailable',
                    'Admin support contact number is not configured yet. Please raise a support ticket from your profile.',
                    [
                      { text: 'OK', style: 'cancel' },
                      { text: 'Raise Ticket', onPress: () => router.push('/(main)/support') },
                    ]
                  );
                  return;
                }
                const cleanSupport = getCleanPhoneNumber(rawSupport) || rawSupport.replace(/[^\d+]/g, '');
                Linking.openURL(`tel:${cleanSupport}`).catch(() => {
                  safeShowAlertAfterModal('Call Failed', 'Could not open phone dialer on this device.');
                });
              }}
            >
              <Ionicons name="headset-outline" size={24} color={colors.primary} />
              <View style={{ marginLeft: 16, flex: 1 }}>
                <Text style={styles.sosActionTitleDark}>HeyShishu Support</Text>
                <Text style={styles.sosActionSubDark}>
                  {supportContact.supportContactNumber
                    ? `24/7 Safety Team (${supportContact.supportContactNumber})`
                    : '24/7 Safety Team'}
                </Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={styles.sosCancelLink} onPress={() => setShowSosModal(false)}>
              <Text style={styles.sosCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      </>)}
    </View>
  );
}

// ── STYLES ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 100, // Safe space for tab bar
  },
  
  // Child Details Card
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 3,
    marginBottom: 32,
  },
  profileRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  profileSection: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 14,
    marginRight: 12,
  },
  name: {
    fontFamily: fonts.rubikBold,
    fontSize: 16,
    color: colors.primary,
  },
  age: {
    fontFamily: fonts.rubik,
    fontSize: 13,
    color: colors.description,
    marginTop: 2,
  },
  detailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  detailsText: {
    fontFamily: fonts.rubikBold,
    fontSize: 14,
    color: colors.primary,
    marginRight: 2,
  },
  pillsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAFAF9',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  onlineDot: {
    width: 8, height: 8, borderRadius: 4,
    backgroundColor: '#4CAF50',
    marginRight: 8,
  },
  pillText: {
    fontFamily: fonts.rubikBold,
    fontSize: 13,
    color: colors.primary,
  },
  pillSecondary: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  pillTextSecondary: {
    fontFamily: fonts.rubik,
    fontSize: 13,
    color: colors.description,
  },

  // Central Timer Ring
  timerRingContainer: {
    alignItems: 'center',
    marginBottom: 40,
  },
  outerRing: {
    width: 260,
    height: 260,
    borderRadius: 130,
    borderWidth: 14,
    borderColor: colors.secondary, // Theme purple indicating active progression
    borderRightColor: '#EAEAEA', // creates a stylized arc look without heavy animation libs
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.white,
    shadowColor: colors.secondary,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  innerCircle: {
    alignItems: 'center',
    width: 220,
    paddingHorizontal: 10,
  },
  timeLabel: {
    fontFamily: fonts.rubik,
    fontSize: 14,
    color: colors.description,
    marginBottom: 8,
  },
  bigTime: {
    fontFamily: fonts.rubikBold,
    fontSize: 48,
    color: colors.primary,
    marginBottom: 8,
    letterSpacing: 2,
    textAlign: 'center',
  },
  elapsedText: {
    fontFamily: fonts.rubik,
    fontSize: 14,
    color: colors.description,
    opacity: 0.8,
  },

  // Voice Recording Area
  recordingArea: {
    alignItems: 'center',
    marginBottom: 30,
  },
  recordingStatusLabel: {
    fontFamily: fonts.rubikBold,
    fontSize: 15,
    color: colors.primary,
    marginBottom: 16,
  },
  audioControlBox: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  micIconBox: {
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: '#FFF0F0',
    justifyContent: 'center', alignItems: 'center',
    shadowColor: colors.error,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8, elevation: 4,
  },
  micIconBoxOff: {
    backgroundColor: colors.description,
    shadowOpacity: 0,
  },
  wavesContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flex: 1,
    paddingHorizontal: 16,
    height: 30,
  },
  waveBar: {
    width: 3,
    backgroundColor: colors.error,
    borderRadius: 2,
  },
  stopBtn: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: '#EAEAEA',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 20,
  },
  stopBtnText: {
    fontFamily: fonts.rubikBold,
    fontSize: 14,
    color: colors.primary,
  },

  // SOS Emergency Button
  sosButton: {
    flexDirection: 'row',
    backgroundColor: '#E53935', // Distinct red for SOS standard across all themes
    paddingVertical: 18,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 20,
    shadowColor: '#E53935',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  sosButtonText: {
    color: colors.white,
    fontFamily: fonts.rubikBold,
    fontSize: 18,
  },

  // Note from Parent
  noteCard: {
    backgroundColor: '#FAFAF9',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  noteTitle: {
    fontFamily: fonts.rubikBold,
    fontSize: 14,
    color: colors.primary,
    marginBottom: 8,
  },
  noteText: {
    fontFamily: fonts.rubik,
    fontSize: 14,
    color: colors.description,
    lineHeight: 20,
  },

  // ── OTP MODAL STYLES ──
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 44 : 30,
  },
  dragIndicator: {
    width: 40, height: 4,
    backgroundColor: '#DDDDE0',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 20,
  },
  modalIconRow: { alignItems: 'center', marginBottom: 16 },
  modalIconBox: {
    width: 60, height: 60, borderRadius: 30,
    justifyContent: 'center', alignItems: 'center',
  },
  modalTitle: {
    fontFamily: fonts.rubikBold,
    fontSize: 22, color: colors.primary,
    textAlign: 'center', marginBottom: 8,
  },
  modalSub: {
    fontFamily: fonts.rubik,
    fontSize: 15, color: colors.description,
    textAlign: 'center', lineHeight: 22,
    marginBottom: 28,
  },
  otpRow: {
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center',
    marginBottom: 28,
  },
  otpInput: {
    width: 45,
    height: 55,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.description,
    borderRadius: 12,
    textAlign: 'center',
    fontSize: 20,
    fontFamily: fonts.rubik,
    color: colors.primary,
    fontWeight: 'bold',
  },
  otpInputFilled: {
    borderColor: colors.primary,
  },
  cancelLink: { alignItems: 'center', padding: 8 },
  cancelText: { fontFamily: fonts.rubik, fontSize: 15, color: colors.description },

  // Center Modal styles for Success Modal
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheetCenter: {
    backgroundColor: colors.white,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
  },
  modalIconBoxCenter: {
    width: 64, height: 64, borderRadius: 32,
    justifyContent: 'center', alignItems: 'center',
    marginBottom: 16,
  },
  modalTitleCenter: {
    fontFamily: fonts.rubikBold,
    fontSize: 20, color: colors.primary,
    textAlign: 'center', marginBottom: 12,
  },
  modalSubCenter: {
    fontFamily: fonts.rubik,
    fontSize: 15, color: colors.description,
    textAlign: 'center', lineHeight: 22,
    marginBottom: 24,
  },

  // SOS Modal Styles
  sosModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sosModalSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 44 : 30,
  },
  sosDragIndicator: {
    width: 40, height: 4,
    backgroundColor: '#DDDDE0',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 20,
  },
  sosModalTitle: {
    fontFamily: fonts.rubikBold,
    fontSize: 22, color: '#E53935',
    textAlign: 'center', marginBottom: 8,
  },
  sosModalSub: {
    fontFamily: fonts.rubik,
    fontSize: 14, color: colors.description,
    textAlign: 'center', lineHeight: 20,
    marginBottom: 24,
  },
  sosActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
    marginBottom: 12,
  },
  sosActionTitleLight: {
    fontFamily: fonts.rubikBold,
    fontSize: 16, color: colors.white,
  },
  sosActionSubLight: {
    fontFamily: fonts.rubik,
    fontSize: 13, color: colors.white, opacity: 0.9,
  },
  sosActionTitleDark: {
    fontFamily: fonts.rubikBold,
    fontSize: 16, color: colors.primary,
  },
  sosActionSubDark: {
    fontFamily: fonts.rubik,
    fontSize: 13, color: colors.description,
  },
  sosCancelLink: {
    alignItems: 'center', padding: 8, marginTop: 8
  },
  sosCancelText: {
    fontFamily: fonts.rubikBold, fontSize: 16, color: colors.description,
  },
  resendBtnRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  resendPrompt: {
    fontFamily: fonts.rubik,
    fontSize: 14,
    color: colors.description,
  },
  resendAction: {
    fontFamily: fonts.rubikBold,
    fontSize: 14,
    color: colors.primary,
  },
});
