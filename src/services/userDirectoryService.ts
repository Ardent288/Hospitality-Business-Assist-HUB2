import { getFirebaseIdToken } from '../firebase';
import type {
  AuthorizedUserRecord,
  HbaCapability,
  HbaUserRole,
  HbaFirebaseIdentityMapping,
  PropertyId,
} from '../types/hba';

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  };
}

export const userDirectoryService = {
  async provisionCaptureOrganisation(organisationId: string): Promise<void> {
    const res = await fetch('/api/users/capture-organisations', {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ organisationId }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error ?? 'Unable to provision Capture organisation.');
    }
  },

  async listCaptureProjectionJobs(userId: string, propertyId: string): Promise<Array<{ id: string; attempts: number; lastError?: string }>> {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/capture-projection-jobs?propertyId=${encodeURIComponent(propertyId)}`, {
      headers: await authHeaders(),
    });
    const data = (await res.json()) as { jobs?: Array<{ id: string; attempts: number; lastError?: string }>; error?: string };
    if (!res.ok || !data.jobs) throw new Error(data.error ?? 'Unable to load Capture projection jobs.');
    return data.jobs;
  },

  async listFirebaseMappings(propertyId: string): Promise<HbaFirebaseIdentityMapping[]> {
    const res = await fetch(`/api/users/firebase-mappings?propertyId=${encodeURIComponent(propertyId)}`, {
      headers: await authHeaders(),
    });
    const data = (await res.json()) as { mappings?: HbaFirebaseIdentityMapping[]; error?: string };
    if (!res.ok || !data.mappings) throw new Error(data.error ?? 'Unable to load Firebase mappings.');
    return data.mappings;
  },

  async approveFirebaseMapping(params: {
    userId: string; propertyId: string; firebaseUid: string; organisationId: string; bindingConfirmed: boolean;
  }): Promise<void> {
    const { userId, ...body } = params;
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/firebase-mapping`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error ?? 'Unable to approve Firebase mapping.');
    }
  },

  async revokeFirebaseMapping(userId: string, propertyId: string): Promise<void> {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/firebase-mapping?propertyId=${encodeURIComponent(propertyId)}`, {
      method: 'DELETE', headers: await authHeaders(),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error ?? 'Unable to revoke Firebase mapping.');
    }
  },

  async retryFirebaseProjection(userId: string, propertyId: string): Promise<void> {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/firebase-mapping/retry`, {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ propertyId }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error ?? 'Unable to retry Capture projection.');
    }
  },

  async listUsers(propertyId: string): Promise<AuthorizedUserRecord[]> {
    const res = await fetch(
      `/api/users?propertyId=${encodeURIComponent(propertyId)}`,
      { headers: await authHeaders() }
    );
    const data = (await res.json()) as { users?: AuthorizedUserRecord[]; error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to load authorized users.');
    }
    return data.users ?? [];
  },

  async addUser(params: {
    propertyId: string;
    email: string;
    displayName?: string;
    role: HbaUserRole;
    assignedProperties: PropertyId[];
    capabilities?: HbaCapability[];
    notes?: string;
  }): Promise<AuthorizedUserRecord> {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as { user?: AuthorizedUserRecord; error?: string };
    if (!res.ok || !data.user) {
      throw new Error(data.error ?? 'Unable to add user.');
    }
    return data.user;
  },

  async updateUser(params: {
    userId: string;
    propertyId: string;
    displayName?: string;
    role?: HbaUserRole;
    assignedProperties?: PropertyId[];
    capabilities?: HbaCapability[];
    active?: boolean;
    notes?: string;
  }): Promise<AuthorizedUserRecord> {
    const { userId, ...body } = params;
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { user?: AuthorizedUserRecord; error?: string };
    if (!res.ok || !data.user) {
      throw new Error(data.error ?? 'Unable to update user.');
    }
    return data.user;
  },

  async removeUser(params: {
    userId: string;
    propertyId: string;
  }): Promise<{ deletedId: string; email: string }> {
    const res = await fetch(
      `/api/users/${encodeURIComponent(params.userId)}?propertyId=${encodeURIComponent(
        params.propertyId
      )}`,
      {
        method: 'DELETE',
        headers: await authHeaders(),
      }
    );
    const data = (await res.json()) as {
      deletedId?: string;
      email?: string;
      error?: string;
    };
    if (!res.ok || !data.deletedId) {
      throw new Error(data.error ?? 'Unable to remove user.');
    }
    return { deletedId: data.deletedId, email: data.email ?? '' };
  },
};
