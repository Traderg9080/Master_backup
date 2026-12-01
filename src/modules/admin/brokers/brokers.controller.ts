import type { Request, Response } from "express";
import {
  archiveBroker,
  createBroker,
  deleteBrokerPermanently,
  getBroker,
  listBrokers,
  setBrokerActivation,
  updateBroker
} from "./brokers.service";
import type { BrokerInput, BrokerListQuery } from "./brokers.validation";
import { uploadObject } from "../../../services/storage.service";

function getAdminId(req: Request, res: Response): string | null {
  const id = req.admin?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

// Responses intentionally match brokers.service.ts frontend contract:
// list -> {items,total,page,pageSize}; detail/save -> Broker directly.
export async function listBrokersController(req: Request, res: Response): Promise<void> {
  const result = await listBrokers(req.query as unknown as BrokerListQuery);
  res.json(result);
}

export async function getBrokerController(req: Request, res: Response): Promise<void> {
  const broker = await getBroker(String(req.params.id));
  res.json(broker);
}

export async function createBrokerController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const broker = await createBroker(req.body as BrokerInput, adminId);
  res.status(201).json(broker);
}

export async function updateBrokerController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const broker = await updateBroker(String(req.params.id), req.body as BrokerInput, adminId);
  res.json(broker);
}

export async function archiveBrokerController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  await archiveBroker(String(req.params.id), adminId);
  res.status(204).send();
}

export async function setBrokerActivationController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const body = req.body as { isActive: boolean };
  const broker = await setBrokerActivation(String(req.params.id), body.isActive, adminId);
  res.json(broker);
}

export async function deleteBrokerPermanentlyController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  await deleteBrokerPermanently(String(req.params.id), adminId);
  res.status(204).send();
}

export async function uploadBrokerLogoController(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ success: false, message: "Logo file is required" });
    return;
  }

  const uploaded = await uploadObject(req.file, "broker-logos");
  // Frontend expects response body { url }, not a nested { success, data } envelope.
  res.status(201).json({ url: uploaded.url, key: uploaded.key });
}
