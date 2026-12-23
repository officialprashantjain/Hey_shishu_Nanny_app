import React, { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Text, Modal, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import { colors } from '../../../../constants/color';
import { fonts } from '../../../../constants/font';
import { useRouter } from 'expo-router';
import { UpcomingBookingCard } from '../../../../src/components/features/UpcomingBookingCard';
import { CustomButton } from '../../../../src/components/common/CustomButton';
import { Ionicons } from '@expo/vector-icons';
import { useDispatch, useSelector } from 'react-redux';
import { fetchConfirmedBookings, fetchOnrunningBookings, startBooking, selectConfirmedBookings, selectOnrunningBookings, selectBookingLoading, fetchTodayShiftContext } from '../../../../src/redux/slices/bookingSlice';
import { useFocusEffect } from '@react-navigation/native';
import { useAlert } from '../../../../src/contexts/AlertContext';
import { promptAndStartCall } from '../../../../src/utils/callLauncher';
import { resolveParentName, resolveParentPhone } from '../../../../src/utils/parentHelper';
import { resolveChildName, resolveChildAge, resolveChildPhoto } from '../../../../src/utils/childHelper';
import { resolveBookingDateAndSchedule, resolveBookingAddress, resolveBookingDistance } from '../../../../src/utils/bookingHelper';

export default function UpcomingBookingScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const { showAlert } = useAlert();

  const confirmedBookings = useSelector(selectConfirmedBookings);
  const onrunningBookings = useSelector(selectOnrunningBookings);
  const isLoading = useSelector(selectBookingLoading);

  const [showLocationModal, setShowLocationModal] = useState(false);
  const [pendingBookingId, setPendingBookingId] = useState(null);
  const [activeTab, setActiveTab] = useState("New Bookings"); // 'New Bookings' or 'Daily Bookings'

  const singleDayBookings = confirmedBookings.filter(
    (b) => b.bookingMode === "single_day" || !b.bookingMode,
  );

  // Combine confirmed + onrunning for multi-day, deduplicating by _id to prevent React key collision
  const multiDayMap = new Map();
  confirmedBookings
    .filter((b) => b.bookingMode === "date_range")
    .forEach((b) => multiDayMap.set(b._id, b));
  onrunningBookings
    .filter((b) => b.bookingMode === "date_range")
    .forEach((b) => multiDayMap.set(b._id, b));
  const multiDayBookings = Array.from(multiDayMap.values());

  const displayedBookings =
    activeTab === "New Bookings" ? singleDayBookings : multiDayBookings;

  useFocusEffect(
    useCallback(() => {
      dispatch(fetchConfirmedBookings());
      dispatch(fetchOnrunningBookings());
    }, [dispatch]),
  );

  const handleStartJourneyClick = (bookingId) => {
    setPendingBookingId(bookingId);
    setShowLocationModal(true);
  };

  const confirmStartJourney = async () => {
    const modalClosedAt = Date.now();
    const showAlertAfterModal = (title, message) => {
      const elapsed = Date.now() - modalClosedAt;
      const waitMs = Platform.OS === 'ios' ? Math.max(0, 350 - elapsed) : 0;
      setTimeout(() => showAlert(title, message), waitMs);
    };
    setShowLocationModal(false);
    console.log("Starting journey for booking:", pendingBookingId);
    const runAfterDismiss = (fn) => {
      if (Platform.OS === "ios") setTimeout(fn, 350);
      else fn();
    };

    try {
      if (activeTab === "Daily Bookings") {
        const resultAction = await dispatch(
          fetchTodayShiftContext(pendingBookingId),
        );
        if (fetchTodayShiftContext.fulfilled.match(resultAction)) {
           if (resultAction.payload) { // Assuming shift is found and attached
             router.push('/(main)/(tabs)/ontheway');
           } else {
             showAlertAfterModal('No Shift', 'There is no shift scheduled or active for today.');
           }
        } else {
           showAlertAfterModal('Error', resultAction.payload || 'Failed to fetch today shift');
        }
      } else {
        const resultAction = await dispatch(startBooking(pendingBookingId));
        if (startBooking.fulfilled.match(resultAction)) {
          runAfterDismiss(() => router.push("/(main)/(tabs)/ontheway"));
        } else {
          showAlertAfterModal('Error', resultAction.payload || 'Failed to start journey');
        }
      }
    } catch (e) {
      showAlertAfterModal('Error', 'Unexpected error occurred while starting journey');
    }
  };

  const mapBookingToCard = (booking) => {
    const { dateStr, timeStr } = resolveBookingDateAndSchedule(booking);
    const addressInfo = resolveBookingAddress(booking.address);

    const childName = resolveChildName(booking.childIds, "Child");
    const childAge = resolveChildAge(booking.childIds) || "";
    const childPhoto = resolveChildPhoto(booking.childIds);
    const childPhotoUrl = booking.childIds?.[0]?.photo || null;

    return {
      id: booking._id,
      childName,
      childAge,
      date: dateStr,
      time: timeStr,
      address:
        addressInfo.mapLocation ||
        `${booking.address?.area || "Sector 45"}, ${booking.address?.city || "Noida"}`,
      distance: resolveBookingDistance(booking),
      childNotes: booking.parentNotes || "",
      childPhoto,
      childPhotoUrl,
      parentPhoto:
        booking.parentId?.profileImage?.url ||
        booking.parentId?.profileImage ||
        require("../../../../assets/icons/nanny-image.svg"),

      parentId: booking.parentId?._id || booking.parentId,
      fullAddress: addressInfo.formattedFullAddress,
      addressDetails: addressInfo,
      parentName: resolveParentName(booking.parentId, booking.contactNumber),
      parentPhone: resolveParentPhone(booking.parentId, booking.contactNumber),
    };
  };

  const handleMessageParent = (item) => {
    router.push({
      pathname: "/(main)/messages/chat",
      params: {
        name: item.parentName,
        parentId: item.parentId,
        receiverId: item.parentId,
        subject: "Babysitting",
      },
    });
  };

  const handleCallParent = (item) => {
    promptAndStartCall({
      router,
      receiverId: item.parentId,
      receiverName: item.parentName,
      bookingId: item.id,
      phone: item.parentPhone,
    });
  };

  const handleViewDetails = (mappedBooking) => {
    router.push({
      pathname: "/(main)/booking-details",
      params: {
        id: mappedBooking.id,
        parentId: mappedBooking.parentId,
        parentName: mappedBooking.parentName,
        parentPhone: mappedBooking.parentPhone,
        parentPhoto: mappedBooking.parentPhoto,
        address: mappedBooking.fullAddress,
        addressDetails: JSON.stringify(mappedBooking.addressDetails || {}),
        distance: mappedBooking.distance,
        childName: mappedBooking.childName,
        childAge: mappedBooking.childAge,
        childPhoto: mappedBooking.childPhotoUrl || mappedBooking.childPhoto,
        childNotes: mappedBooking.childNotes,
        date: mappedBooking.date,
        time: mappedBooking.time,
      },
    });
  };

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.pageHeader}>
          <Text style={styles.pageTitle}>Upcoming Sessions</Text>
          <Text style={styles.pageSubtitle}>
            Select a booking to start your journey.
          </Text>
        </View>

        <View style={styles.tabContainer}>
          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === "New Bookings" && styles.activeTabButton,
            ]}
            onPress={() => setActiveTab("New Bookings")}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === "New Bookings" && styles.activeTabText,
              ]}
            >
              Single Day ({singleDayBookings.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === "Daily Bookings" && styles.activeTabButton,
            ]}
            onPress={() => setActiveTab("Daily Bookings")}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === "Daily Bookings" && styles.activeTabText,
              ]}
            >
              Multi Day ({multiDayBookings.length})
            </Text>
          </TouchableOpacity>
        </View>

        {isLoading && displayedBookings.length === 0 ? (
          <ActivityIndicator
            size="large"
            color={colors.primary}
            style={{ marginTop: 20 }}
          />
        ) : displayedBookings.length === 0 ? (
          <Text
            style={{
              ...styles.pageSubtitle,
              textAlign: "center",
              marginTop: 20,
            }}
          >
            No upcoming bookings scheduled here.
          </Text>
        ) : (
          displayedBookings.map((booking) => {
            const mapped = mapBookingToCard(booking);
            return (
              <UpcomingBookingCard
                key={mapped.id}
                data={mapped}
                onStartJourney={() => handleStartJourneyClick(mapped.id)}
                onMessage={() => handleMessageParent(mapped)}
                onCall={() => handleCallParent(mapped)}
                onViewDetails={() => handleViewDetails(mapped)}
              />
            );
          })
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      <Modal
        visible={showLocationModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowLocationModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalIconBox}>
              <Ionicons name="location" size={32} color={colors.primary} />
            </View>
            <Text style={styles.modalTitle}>Location Access Required</Text>
            <Text style={styles.modalSub}>
              To help parents track your estimated arrival time and for your
              safety, HeyShishu needs your location even when the app is
              minimized.
            </Text>

            <CustomButton
              title="Allow Location Access"
              onPress={confirmStartJourney}
              style={{
                borderRadius: 30,
                marginBottom: 12,
                backgroundColor: colors.primary,
                width: "100%",
              }}
            />
            <TouchableOpacity
              style={styles.cancelLink}
              onPress={() => setShowLocationModal(false)}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

// Styling based on HeyShishu Theme
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 40,
  },
  pageHeader: {
    marginBottom: 20,
  },
  pageTitle: {
    fontFamily: fonts.rubikBold,
    fontSize: 20,
    color: colors.primary,
  },
  pageSubtitle: {
    fontFamily: fonts.rubik,
    fontSize: 14,
    color: colors.description,
    marginTop: 4,
  },
  tabContainer: {
    flexDirection: "row",
    marginBottom: 20,
    backgroundColor: "#fff",
    borderRadius: 30,
    padding: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 26,
  },
  activeTabButton: {
    backgroundColor: colors.primary,
  },
  tabText: {
    fontFamily: fonts.rubikBold,
    fontSize: 14,
    color: colors.description,
  },
  activeTabText: {
    color: colors.white,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    padding: 24,
  },
  modalSheet: {
    backgroundColor: colors.white,
    borderRadius: 24,
    padding: 24,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 8,
  },
  modalIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#EAEFFF",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    fontFamily: fonts.rubikBold,
    fontSize: 20,
    color: colors.primary,
    textAlign: "center",
    marginBottom: 12,
  },
  modalSub: {
    fontFamily: fonts.rubik,
    fontSize: 15,
    color: colors.description,
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 24,
  },
  cancelLink: { padding: 10 },
  cancelText: {
    fontFamily: fonts.rubikBold,
    fontSize: 15,
    color: colors.description,
  },
});
