"use server";

import { generateObject } from "ai";
import { google } from "@ai-sdk/google";

import { db } from "@/firebase/admin";
import { feedbackSchema } from "@/constants";

/** Create or update feedback for an interview */
export async function createFeedback(params: CreateFeedbackParams) {
  const { interviewId, userId, transcript, feedbackId } = params;

  if (!interviewId || !userId || !transcript) {
    console.error("Missing parameters for createFeedback");
    return { success: false };
  }

  try {
    const formattedTranscript = transcript
      .map(
        (sentence: { role: string; content: string }) =>
          `- ${sentence.role}: ${sentence.content}\n`
      )
      .join("");

    const { object } = await generateObject({
      model: google("gemini-2.0-flash-001", { structuredOutputs: false }),
      schema: feedbackSchema,
      prompt: `
        You are an AI interviewer analyzing a mock interview. Evaluate the candidate based on structured categories. Be thorough and detailed. Highlight mistakes and areas for improvement.
        Transcript:
        ${formattedTranscript}

        Score the candidate from 0 to 100 in:
        - Communication Skills
        - Technical Knowledge
        - Problem-Solving
        - Cultural & Role Fit
        - Confidence & Clarity
      `,
      system:
        "You are a professional interviewer analyzing a mock interview. Evaluate based on structured categories.",
    });

    const feedback = {
      interviewId,
      userId,
      totalScore: object.totalScore,
      categoryScores: object.categoryScores,
      strengths: object.strengths,
      areasForImprovement: object.areasForImprovement,
      finalAssessment: object.finalAssessment,
      createdAt: new Date().toISOString(),
    };

    const feedbackRef = feedbackId
      ? db.collection("feedback").doc(feedbackId)
      : db.collection("feedback").doc();

    await feedbackRef.set(feedback);

    return { success: true, feedbackId: feedbackRef.id };
  } catch (error) {
    console.error("Error saving feedback:", error);
    return { success: false };
  }
}

/** Get single interview by ID */
export async function getInterviewById(id: string): Promise<Interview | null> {
  if (!id) return null;

  try {
    const interview = await db.collection("interviews").doc(id).get();
    return interview.exists
      ? ({ id: interview.id, ...interview.data() } as Interview)
      : null;
  } catch (error) {
    console.error("Error fetching interview by ID:", error);
    return null;
  }
}

/** Get feedback for a specific interview & user */
export async function getFeedbackByInterviewId(
  params: GetFeedbackByInterviewIdParams
): Promise<Feedback | null> {
  const { interviewId, userId } = params;
  if (!interviewId || !userId) return null;

  try {
    const querySnapshot = await db
      .collection("feedback")
      .where("interviewId", "==", interviewId)
      .where("userId", "==", userId)
      .limit(1)
      .get();

    if (querySnapshot.empty) return null;

    const feedbackDoc = querySnapshot.docs[0];
    return { id: feedbackDoc.id, ...feedbackDoc.data() } as Feedback;
  } catch (error) {
    console.error("Error fetching feedback by interview ID:", error);
    return null;
  }
}

/** Get latest interviews optionally excluding a user */
export async function getLatestInterviews(
  params: GetLatestInterviewsParams
): Promise<Interview[]> {
  const { userId, limit = 20 } = params;

  try {
    // Query only finalized interviews and order by createdAt
    const snapshot = await db
      .collection("interviews")
      .where("finalized", "==", true)
      .orderBy("createdAt", "desc")
      .limit(limit)
      .get();

    let interviews = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Interview[];

    // Filter out current user's interviews client-side to avoid Firestore != issue
    if (userId) {
      interviews = interviews.filter((i) => i.userId !== userId);
    }

    return interviews;
  } catch (error) {
    console.error("Error fetching latest interviews:", error);
    return [];
  }
}

/** Get interviews by specific user */
export async function getInterviewsByUserId(
  userId?: string
): Promise<Interview[]> {
  if (!userId) return [];

  try {
    // Query interviews by userId and order by createdAt
    const snapshot = await db
      .collection("interviews")
      .where("userId", "==", userId)
      .orderBy("createdAt", "desc")
      .get();

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Interview[];
  } catch (error: any) {
    // Fallback: client-side sort if index is missing
    if (error.code === 9) {
      const fallbackSnapshot = await db
        .collection("interviews")
        .where("userId", "==", userId)
        .get();

      return fallbackSnapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as Interview))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    console.error("Error fetching interviews by user:", error);
    return [];
  }
}
