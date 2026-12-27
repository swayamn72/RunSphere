import CoreLocation
import ExpoModulesCore
import HealthKit

/**
 * Reads running workouts from Apple Health (ADR-0020). Read only: TURFR never
 * writes to Health. Everything is handed over raw and cleaned up in
 * `src/apple-health-model.ts`, where it is tested; this file only asks.
 *
 * Apple never says whether reading was refused, so a refusal looks the same as
 * having no runs.
 */
public class TurfrHealthModule: Module {
  private let store = HKHealthStore()

  private var readTypes: Set<HKObjectType> {
    [
      HKObjectType.workoutType(),
      HKSeriesType.workoutRoute(),
      HKQuantityType(.heartRate)
    ]
  }

  public func definition() -> ModuleDefinition {
    Name("TurfrHealth")

    Function("isAvailable") { () -> Bool in
      HKHealthStore.isHealthDataAvailable()
    }

    // Apple's own sheet. It throws when the app was signed without Health access.
    AsyncFunction("requestAccess") { () async throws -> Void in
      try await self.store.requestAuthorization(toShare: [], read: self.readTypes)
    }

    // True once the sheet has been answered, whatever the answer was.
    AsyncFunction("wasAsked") { () async throws -> Bool in
      try await self.store.statusForAuthorizationRequest(toShare: [], read: self.readTypes)
        == .unnecessary
    }

    AsyncFunction("runningWorkouts") { (from: Double, to: Double) async throws -> [[String: Any]] in
      let inWindow = HKQuery.predicateForSamples(
        withStart: Self.date(from), end: Self.date(to), options: .strictStartDate)
      let query = HKSampleQueryDescriptor(
        predicates: [
          .workout(
            NSCompoundPredicate(andPredicateWithSubpredicates: [
              inWindow, HKQuery.predicateForWorkouts(with: .running)
            ]))
        ],
        sortDescriptors: [SortDescriptor(\.startDate)])
      return try await query.result(for: self.store).map { workout in
        var found: [String: Any] = [
          "id": workout.uuid.uuidString,
          "startTime": Self.milliseconds(workout.startDate),
          "endTime": Self.milliseconds(workout.endDate),
          "indoor": workout.metadata?[HKMetadataKeyIndoorWorkout] as? Bool ?? false,
          "typedIn": workout.metadata?[HKMetadataKeyWasUserEntered] as? Bool ?? false
        ]
        // Never the source's name: "Asha's Apple Watch" carries the runner's own.
        found["productType"] = workout.sourceRevision.productType
        found["manufacturer"] = workout.device?.manufacturer
        found["model"] = workout.device?.model
        return found
      }
    }

    AsyncFunction("route") { (id: String) async throws -> [[String: Any]] in
      guard let workout = try await self.workout(id) else { return [] }
      let routes = try await HKSampleQueryDescriptor(
        predicates: [.workoutRoute(HKQuery.predicateForObjects(from: workout))],
        sortDescriptors: [SortDescriptor(\.startDate)]
      ).result(for: self.store)
      var points: [[String: Any]] = []
      // A run can hold more than one stretch of route, each sent in batches.
      for route in routes {
        for try await location in HKWorkoutRouteQueryDescriptor(route).results(for: self.store) {
          points.append(Self.point(location))
        }
      }
      return points
    }

    AsyncFunction("heartRate") { (from: Double, to: Double) async throws -> [[String: Any]] in
      let beatsPerMinute = HKUnit.count().unitDivided(by: .minute())
      let inWindow = HKQuery.predicateForSamples(
        withStart: Self.date(from), end: Self.date(to), options: .strictStartDate)
      return try await HKSampleQueryDescriptor(
        predicates: [.quantitySample(type: HKQuantityType(.heartRate), predicate: inWindow)],
        sortDescriptors: [SortDescriptor(\.startDate)]
      ).result(for: self.store).map { sample in
        [
          "at": Self.milliseconds(sample.startDate),
          "bpm": sample.quantity.doubleValue(for: beatsPerMinute)
        ]
      }
    }
  }

  private func workout(_ id: String) async throws -> HKWorkout? {
    guard let uuid = UUID(uuidString: id) else { return nil }
    return try await HKSampleQueryDescriptor(
      predicates: [.workout(HKQuery.predicateForObject(with: uuid))],
      sortDescriptors: [],
      limit: 1
    ).result(for: store).first
  }

  private static func date(_ milliseconds: Double) -> Date {
    Date(timeIntervalSince1970: milliseconds / 1000)
  }

  private static func milliseconds(_ date: Date) -> Double {
    (date.timeIntervalSince1970 * 1000).rounded()
  }

  private static func point(_ location: CLLocation) -> [String: Any] {
    var point: [String: Any] = [
      "at": milliseconds(location.timestamp),
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude
    ]
    // A negative accuracy is Core Location's way of saying the value is no good.
    if location.horizontalAccuracy >= 0 { point["accuracy"] = location.horizontalAccuracy }
    if location.verticalAccuracy >= 0 { point["altitude"] = location.altitude }
    return point
  }
}
