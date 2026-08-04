import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CreateJobForm } from "@/features/jobs/components/create-job-form";
import { ApiError } from "@/services/api";

const postMock = vi.fn();

vi.mock("@/services/api", async () => {
  const actual = await vi.importActual<typeof import("@/services/api")>("@/services/api");
  return {
    ...actual,
    api: { get: vi.fn(), post: (...args: unknown[]) => postMock(...args) },
  };
});

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CreateJobForm />
    </QueryClientProvider>,
  );
}

describe("CreateJobForm", () => {
  beforeEach(() => {
    postMock.mockReset();
  });

  it("shows a client-side validation error for an invalid source URL, without calling the API", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Source URL"), "not a url");
    await user.click(screen.getByRole("button", { name: /create job/i }));

    expect(await screen.findByText(/valid url/i)).toBeInTheDocument();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("maps a server-side 422 field error back onto the source URL field", async () => {
    postMock.mockRejectedValueOnce(
      new ApiError(422, "Validation failed", { sourceUrl: ["That URL isn't reachable"] }),
    );
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Source URL"), "https://example.com/video.mp4");
    await user.click(screen.getByRole("button", { name: /create job/i }));

    expect(await screen.findByText("That URL isn't reachable")).toBeInTheDocument();
  });

  it("resets the form after a successful submission", async () => {
    postMock.mockResolvedValueOnce({
      id: "j_1",
      title: "video",
      sourceUrl: "https://example.com/video.mp4",
      status: "NEW",
      createdAt: new Date(0).toISOString(),
    });
    const user = userEvent.setup();
    renderForm();

    const urlInput = screen.getByLabelText("Source URL") as HTMLInputElement;
    await user.type(urlInput, "https://example.com/video.mp4");
    await user.click(screen.getByRole("button", { name: /create job/i }));

    await waitFor(() => expect(urlInput.value).toBe(""));
  });
});
