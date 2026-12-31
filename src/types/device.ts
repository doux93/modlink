import type { Readings } from "../services/modemReadings";
import type { Project } from "../services/recentProjects";
export interface DeviceSession {
  port: string;
  baud: number;
  generation: number;
  connected: boolean;
  closing?: boolean;
  profileId: string;
  firmware: string;
  project?: Project;
  readings?: Readings;
  identification?: "detecting" | "matched" | "unmatched" | "failed";
  profileSource?: "detected" | "manual";
  identificationError?: string;
}

/** An AT session with an optional paired log port. */
export interface DeviceGroup {
  id: string;
  name: string;
  atPort: string;
  logPort: string;
  closing?: boolean;
}

