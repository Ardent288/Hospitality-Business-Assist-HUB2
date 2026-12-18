import { getFirebaseIdToken } from '../firebase';
import type {
  AuthorizedUserRecord,
  HbaCapability,
  HbaUserRole,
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
